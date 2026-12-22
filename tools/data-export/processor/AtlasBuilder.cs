using System.Collections.Concurrent;
using System.IO.Compression;
using export;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.Advanced;
using SixLabors.ImageSharp.Formats.Png;
using SixLabors.ImageSharp.Formats.Webp;
using SixLabors.ImageSharp.PixelFormats;

namespace Source
{
    /// <summary>
    /// Replaces the upstream atlas builder. The layout is the same: 256 icons per
    /// row in list order, at the size the game drew them. Icons are decoded
    /// independently, so every core can work on them.
    /// </summary>
    public class AtlasBuilder : IDisposable
    {
        private const int Columns = 1 << IconAtlas.DimensionBits;
        private const int Size = IconAtlas.ImageSize;

        // A WebP image is at most 16383 pixels wide, a little less than the atlas.
        private const int BlockColumns = Columns / 2;
        private const int BlockRows = 2;

        // An encoder needs several hundred bytes of working memory per pixel.
        private const int SmoothingWorkers = 5;

        private readonly ZipArchive archive;
        private readonly string savePath;

        public AtlasBuilder(string archivePath, string savePath)
        {
            archive = ZipFile.OpenRead(archivePath);
            this.savePath = Path.ChangeExtension(savePath, ".png");
        }

        private ZipArchiveEntry FindEntry(string path)
        {
            var entry = archive.GetEntry(path);
            if (entry != null) return entry;
            // Generic goods may intentionally resolve to their first rendered sibling.
            // NBT-specific goods must match exactly or the wrong variant would be shown.
            var fileName = Path.GetFileNameWithoutExtension(path);
            var separator = fileName.IndexOf('~');
            if (separator >= 0 && separator != fileName.LastIndexOf('~'))
                throw new InvalidDataException(
                    "Image archive has no render for " + path +
                    ". Mutable item renderers must preserve their persisted image path.");
            var prefix = path.Substring(0, path.Length - 4);
            entry = archive.Entries.FirstOrDefault(
                candidate => candidate.FullName.StartsWith(prefix, StringComparison.Ordinal));
            if (entry == null) Console.WriteLine("Unable to find archive entry for " + prefix);
            return entry;
        }

        public string BuildAtlas(List<string> iconsPaths)
        {
            var rows = (iconsPaths.Count - 1) / Columns + 1;
            Console.WriteLine($"Building a {Columns * Size}x{rows * Size} atlas of {iconsPaths.Count} icons");
            using var atlas = new Image<Rgba32>(Columns * Size, rows * Size);
            using (var pending = new BlockingCollection<(int index, byte[] png)>(4096))
            {
                var workers = Enumerable.Range(0, Environment.ProcessorCount).Select(_ => Task.Run(() =>
                {
                    foreach (var (index, png) in pending.GetConsumingEnumerable())
                        Draw(atlas, index, png);
                })).ToArray();
                // A ZIP archive has a single read position, so one thread feeds the rest.
                for (var i = 0; i < iconsPaths.Count; i++)
                {
                    if (iconsPaths[i] == null) continue;
                    var entry = FindEntry(iconsPaths[i]);
                    if (entry == null) continue;
                    var png = new byte[entry.Length];
                    using (var stream = entry.Open()) stream.ReadExactly(png);
                    while (!pending.TryAdd((i, png), 1000))
                        if (workers.Any(worker => worker.IsFaulted)) Task.WaitAll(workers);
                }
                pending.CompleteAdding();
                Task.WaitAll(workers);
            }
            Console.WriteLine("Smoothing");
            SmoothNoise(atlas, rows);
            Console.WriteLine("Saving");
            Configuration.Default.MemoryAllocator.ReleaseRetainedResources();
            // The pack builder cuts this into WebP sheets. PNG is written row by row,
            // while a WebP encoder needs several copies of the whole atlas.
            atlas.Save(savePath, new PngEncoder
            {
                CompressionLevel = PngCompressionLevel.BestSpeed,
                FilterMethod = PngFilterMethod.Up,
                SkipMetadata = true,
            });
            Console.WriteLine($"Atlas creation complete. Saved to: {savePath}");
            return savePath;
        }

        private static void Draw(Image<Rgba32> atlas, int index, byte[] png)
        {
            using var icon = Image.Load<Rgba32>(png);
            if (icon.Width != IconAtlas.ImageSize || icon.Height != IconAtlas.ImageSize)
                throw new InvalidDataException($"Icon {index} is {icon.Width}x{icon.Height}");
            Copy(icon, atlas, index % Columns * Size, index / Columns * Size);
        }

        /// <summary>
        /// Near-lossless WebP evens out barely visible noise, which makes the published
        /// sheets much smaller. Blocks are independent and end on icon edges.
        /// </summary>
        private static void SmoothNoise(Image<Rgba32> atlas, int rows)
        {
            Parallel.For(0, ((rows - 1) / BlockRows + 1) * (Columns / BlockColumns), new ParallelOptions { MaxDegreeOfParallelism = SmoothingWorkers }, block =>
            {
                const int width = BlockColumns * Size;
                var left = block % (Columns / BlockColumns) * width;
                var top = block / (Columns / BlockColumns) * BlockRows * Size;
                var height = Math.Min(BlockRows * Size, atlas.Height - top);
                using var part = new Image<Rgba32>(width, height);
                for (var y = 0; y < height; y++)
                    atlas.DangerousGetPixelRowMemory(top + y).Slice(left, width).CopyTo(part.DangerousGetPixelRowMemory(y));
                using var buffer = new MemoryStream();
                part.Save(buffer, new WebpEncoder
                {
                    FileFormat = WebpFileFormatType.Lossless,
                    NearLossless = true,
                    NearLosslessQuality = 60,
                    SkipMetadata = true,
                });
                buffer.Position = 0;
                using var smooth = Image.Load<Rgba32>(buffer);
                Copy(smooth, atlas, left, top);
            });
        }

        private static void Copy(Image<Rgba32> source, Image<Rgba32> target, int left, int top)
        {
            for (var y = 0; y < source.Height; y++)
                source.DangerousGetPixelRowMemory(y).CopyTo(target.DangerousGetPixelRowMemory(top + y).Slice(left));
        }

        public void Dispose() => archive.Dispose();
    }
}
