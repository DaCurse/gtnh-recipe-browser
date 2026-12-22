# Runs the export client where nobody has to see, close or clean it up.
#
# - Its windows open on a private Windows desktop, never on the user's.
# - It belongs to a job object that Windows destroys together with this script,
#   so the client cannot outlive the export, whatever kills the export.
# - The client is also ended as soon as the parent process (Node) disappears.
param([Parameter(Mandatory=$true)][string]$Java,
      [Parameter(Mandatory=$true)][string]$ArgumentFile,
      [Parameter(Mandatory=$true)][string]$LogFile,
      [Parameter(Mandatory=$true)][string]$Directory,
      [Parameter(Mandatory=$true)][int]$ParentId)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class ExportClient {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct StartupInfo {
    public int cb; public string reserved; public string desktop; public string title;
    public int x, y, xSize, ySize, xChars, yChars, fill, flags;
    public short showWindow, reserved2; public IntPtr reserved3;
    public IntPtr input, output, error;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct ProcessInformation { public IntPtr process, thread; public int processId, threadId; }
  [StructLayout(LayoutKind.Sequential)]
  private struct SecurityAttributes { public int length; public IntPtr descriptor; public int inherit; }
  [StructLayout(LayoutKind.Sequential)]
  private struct BasicLimits {
    public long processTime, jobTime; public uint flags; public UIntPtr minSet, maxSet;
    public uint activeProcesses; public UIntPtr affinity; public uint priority, scheduling;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct ExtendedLimits {
    public BasicLimits basic;
    public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes;
    public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
  }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool CreateProcessW(string application, StringBuilder command, IntPtr processSecurity,
    IntPtr threadSecurity, bool inherit, uint flags, IntPtr environment, string directory,
    ref StartupInfo startup, out ProcessInformation information);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern IntPtr CreateFileW(string path, uint access, uint share, ref SecurityAttributes security,
    uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern IntPtr CreateJobObjectW(IntPtr security, IntPtr name);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits limits, int length);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern IntPtr OpenProcess(uint access, bool inherit, int id);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool all, uint milliseconds);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint access,
    IntPtr security);
  private static void Check(bool ok, string action) {
    if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), action);
  }
  // CommandLineToArgvW quoting.
  private static string Quote(string value) {
    var result = new StringBuilder("\""); int slashes = 0;
    foreach (char character in value) {
      if (character == '\\') { slashes++; continue; }
      result.Append('\\', character == '"' ? slashes * 2 + 1 : slashes);
      result.Append(character); slashes = 0;
    }
    return result.Append('\\', slashes * 2).Append('"').ToString();
  }
  public static int Run(string java, string[] arguments, string log, string directory, int parentId) {
    IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    Check(job != IntPtr.Zero, "create job");
    var limits = new ExtendedLimits();
    limits.basic.flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    Check(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)), "configure job");
    IntPtr parent = OpenProcess(0x00100000, false, parentId); // SYNCHRONIZE
    Check(parent != IntPtr.Zero, "open parent process");
    string desktop = "gtnh-export-" + System.Diagnostics.Process.GetCurrentProcess().Id;
    Check(CreateDesktopW(desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero) != IntPtr.Zero,
      "create desktop"); // GENERIC_ALL
    var security = new SecurityAttributes { length = Marshal.SizeOf(typeof(SecurityAttributes)), inherit = 1 };
    IntPtr output = CreateFileW(log, 0x40000000, 3, ref security, 2, 0x80, IntPtr.Zero);
    IntPtr input = CreateFileW("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero);
    Check(output != new IntPtr(-1) && input != new IntPtr(-1), "open log");
    var startup = new StartupInfo {
      cb = Marshal.SizeOf(typeof(StartupInfo)), desktop = desktop, flags = 0x100, // STARTF_USESTDHANDLES
      input = input, output = output, error = output
    };
    var command = new StringBuilder(Quote(java));
    foreach (string argument in arguments) command.Append(' ').Append(Quote(argument));
    ProcessInformation child;
    // CREATE_SUSPENDED | CREATE_NO_WINDOW: it enters the job before it can run or spawn anything.
    Check(CreateProcessW(java, command, IntPtr.Zero, IntPtr.Zero, true, 0x08000004, IntPtr.Zero, directory,
      ref startup, out child), "start client");
    if (!AssignProcessToJobObject(job, child.process)) {
      int error = Marshal.GetLastWin32Error();
      TerminateJobObject(job, 1);
      throw new Win32Exception(error, "assign client to job");
    }
    ResumeThread(child.thread);
    Console.WriteLine(child.processId);
    if (WaitForMultipleObjects(2, new[] { child.process, parent }, false, 0xFFFFFFFF) != 0) {
      TerminateJobObject(job, 1);
      return 1;
    }
    uint code;
    Check(GetExitCodeProcess(child.process, out code), "read exit code");
    TerminateJobObject(job, 0); // Anything the client itself started.
    return unchecked((int)code);
  }
}
'@
$jvmArguments = [string[]](ConvertFrom-Json -InputObject ([System.IO.File]::ReadAllText($ArgumentFile)))
exit [ExportClient]::Run($Java, $jvmArguments, $LogFile, $Directory, $ParentId)
