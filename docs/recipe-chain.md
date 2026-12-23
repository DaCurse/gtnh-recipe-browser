# Recipe chains

Recipe Chain finds the recipes that lead from what you have to what you want, using the ordinary recipes of the selected
dataset. Each target is solved on its own and may use only some of the starting items.

It answers "can I get there?" and leaves amounts, energy, voltage, owned machines and speed to you. An output with a
chance counts as possible.

## Two ways to search

|                       | Allow other ingredients (default)                                   | Off (strict)                                                   |
| --------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| Inputs you don't have | Allowed, listed under **Also needs** with molds, circuits and tools | Not allowed. Everything is supplied or made in an earlier step |
| Shape                 | Follows a consumed starting item through recipes                    | Includes branches, in the order they depend on each other      |
| More routes come from | Shorter routes and fewer borrowed items first                       | Leaving out combinations of steps from the first solution      |

## Limits

| Limit                      | Value                                                             |
| -------------------------- | ----------------------------------------------------------------- |
| Routes per target          | 10, then 25 and 50 with **Find more**                             |
| Steps (**Up to**)          | 6, 12 (default), 24 or 32                                         |
| Recipes in one route       | 128. Larger ones show a message                                   |
| First search with extras   | 20,000 processed states and 3 million checks                      |
| Open states                | 12,000, trimmed to the best half. Up to 24,000 for wider searches |
| Histories per intermediate | Twice the requested routes, up to 100                             |

- **Find more** also raises the work limits. Found routes and the selected one stay, and **Stop looking** keeps them.
- Counts mean routes found so far. When the limit is reached without a route, the page says **Nothing found so far** and
  offers to keep looking.
- A route's recipes load when it is selected.
- From 1,000px width the steps run left to right in their own scroll area. Smaller screens list them downward.

## What counts as a route

**Exact items.** The solver tells every material, isotope, NBT variant and fluid apart by its exact ID. Melting,
grinding or enriching are found as the recipes they are, also through forms in between.

**Accepted alternatives.** One member of an ore dictionary or ingredient group fills the input. It keeps its own
identity.

**Tools and catalysts.** An input that isn't consumed can't start a route. An output with zero chance can't continue
one.

**Borrowed items.** In the search with extras, each intermediate remembers which consumed inputs were borrowed.

- A borrowed item stays borrowed when a recipe gives it back.
- A route is dropped if its borrowed inputs alone could make the target with the same steps, plus processing with a
  single consumed input.
- Tools that aren't consumed don't count as borrowed.

**Order of the search.** A reverse search first drops directions that can't reach the target within the step limit.
Split products can be processed on their own to supply an input before they are combined again.

**Example.** 2.9.0 has Molten Iron → Iron Ingot → Iron Dust with a Fluid Solidifier and a Macerator. The ingot mold is
listed as an extra. The strict search finds this route only if the mold is supplied.

Two wrong routes that tests keep out: Pu241 → borrowed and recovered tungsten → Pu239, and oil → lubricant → recovered
cell → diesel from outside.

## The index

`npm run build:chain-index` builds it for every version in `versions-v7.json`. The export runs it for you.

- It is made from the published, hash-checked recipe, group and goods files. Unknown references, duplicate recipes,
  wrong amounts or chances, and missing recipes stop the build. Two builds must give the same hashes.
- [`recipe-chain-index.json`](../public/recipe-chain-index.json) lists each dataset's file, size, hash, and number of
  recipes and nodes. The files are in `public/assets/recipe-chains/`. Each is tied to the SHA-256 of `JSON.stringify` of
  its parsed manifest.

## In the browser

- The index loads once a start and a target are set. It is kept with the dataset's rebuildable data and deleted with it.
  Open a chain once to have it offline, because dataset downloads leave it out.
- One worker unpacks it, builds the graph and searches. Later searches reuse the graph.
- A new query replaces the running one. Leaving or clearing the page stops it.
- Every step shown is read from its original recipe record.

Unit tests cover form changes, exact items, alternatives, cycles, branches, step limits, cancelling, index checks, a
graph with 18 routes that must all be found with 25 requested, and strict search beyond five alternatives. Browser tests
cover the iron route, strict mode, graph reuse, refresh, shared links, phones and clearing.
