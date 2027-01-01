# Recipe chains

Recipe Chain finds the recipes that lead from what you have to what you want, using the ordinary recipes of the selected
dataset. Each target is solved on its own and may use only some of the starting items.

It answers "can I get there?" and leaves amounts, energy, voltage, owned machines and speed to you. An output with a
chance counts as possible, but surer ways come first.

With nothing chosen, the page offers the examples of `src/lib/finder/ChainExamples.svelte`, less those whose items the
version doesn't have.

## Two ways to search

|                       | Allow other ingredients (default)                                                             | Off (strict)                                                   |
| --------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Inputs you don't have | Allowed, listed once under **Also needs** after the last step, with molds, circuits and tools | Not allowed. Everything is supplied or made in an earlier step |
| Shape                 | Follows a consumed starting item through recipes                                              | Includes branches, in the order they depend on each other      |
| More routes come from | Other ways through other materials                                                            | Leaving out combinations of steps from the first solution      |

## Through an intermediate

An optional intermediate leaves only ways that use it. It works with and without an input. The search remembers whether
a way has passed it yet, so that whole ways are compared, and none goes through the output to get there.

- Any form of the material will do: the dust, the molten form or a cell of it. If the start or the output is of the same
  material, it has to be the chosen item.
- An ore block counts as the raw and crushed ore it breaks into, which no recipe says. Veins show the block.
- A step may also take it beside what it carries, as platinum powder takes aqua regia. That costs a bit more than going
  through it, and has to be the chosen item, as a machine casing is no steel ingot.
- Without an input, the best way may only take it beside. The list then has the ways to the intermediate itself, each
  with the rest of that way from there on. Prismatic acid through boron plasma starts with lithium ore, goes through
  fusion, and then on through prismatic gas. What nobody makes, such as water, starts the route itself.
- Every way takes other ingredients then. **Allow other ingredients** isn't offered.

`src/lib/finder/recipeChainPassage.ts` decides what counts, and `src/lib/finder/recipeChainThrough.ts` puts the two halves
together.

Any item in the steps can go to the inputs, the middle or the outputs. A mouse drags it there, and the sides stay in view
meanwhile. What is on a side can be dragged to another the same way. On touch, the menu of an item has a button for each side. `src/lib/items/itemPlaces.svelte.ts` does both, and
`src/lib/finder/placeIngredient.ts` decides what the search becomes.

## Without an input

With one output and no input, the page works back to what the world gives. It lists sources under **Made from**,
selects the first, and searches for routes from it as if it were the input.

- **What counts as a source.** The ores and fluids on NEI's pages about veins, small ores, underground fluids and meteors,
  the ores of Space Mining, and a short list in `src/lib/finder/chainSources.ts` of what is everywhere, grows or drops
  from mobs. The route begins with NEI's own page about it, such as its vein, the nearest first. Only a source without
  such a page gets a sentence about where it is found. Asteroids only add ores that no planet has. An ore that planets
  and meteors both have offers the pages of both, and starts with what comes sooner. Meteors also bring rock, glass and
  blocks of metal, so of other blocks only those count that the ore dictionary calls an ore, such as ancient debris.
- **What the data lacks.** Many ores exist only as items, such as rubidium ore, and are never offered. Other mods place
  some ores that no NEI page mentions, such as cobalt in the Nether. They are missing, and not added by hand.
- **Air from other places, and scrap.** Nether air, toxic air and scrap have no recipe or page either, as only the code of
  the Air Intake Hatch and the recycler knows of them. `COLLECTED` in `chainSources.ts` names all three, with the machine
  and the dimension. They are the only exceptions of this kind.
- **What comes last.** Some ways work, but few players have them before one of the others. They follow all others, by
  when they come, and `src/lib/finder/chainAsides.ts` finds them:
  - Bees, crops, mob drops and the trades of the vending machine, from their NEI pages. A mob counts if it drops the item
    at least every fourth time, whoever kills it and wherever. Those of the game itself come first on its pages.
  - Machines with recipes that take nothing, such as the Mass Fabricator, the Void Miner, the Eye of Harmony, the Algae
    Farm and the Zhuhai Fishing Port. That recipe is the first step of the route.
  - The Planetary Gas Siphon and the Space Pumping Module, which bring fluids from other planets.

  Each kind gets one button, for its easiest way. It has to be about the output: it starts with the same material, or
  with something that has no other origin and mainly gives the output, as a silver comb does. If one gives the output
  itself, the button leads to its page, and there are no steps to show. A trade only counts if it sells the output, or a
  cell of it. What a player has from the start without digging, such as wood, needs none of these, unless one gives just
  that: sticky resin is sold.

  If nothing dug up leads to an output, all of these count as sources like any other, and the list goes by when each
  comes. Prismatic acid is made of algae, and nitrogen only helps, so the algae are listed and the nitrogen isn't. Lines
  of materials made for the output count then too: UU-Matter takes amplifier, which is made of scrap or UUA berries.

  Mobs come first instead if players hunt them for the item, or if they are there before the first of the other ways: a
  nether star comes from the Wither, not from an ore on a far planet. Nobody hunts mobs for the metal of a common ore.

- **How they are found.** One search back from the output gives the cheapest way from every item, with the costs below.
  Sources from later planets cost more, and so do ways that borrow an ingredient that comes late. A meteor is as late as
  the item that it takes, and an ore that several bring starts with the soonest of them. What takes a source or a
  machine from past the middle of the game comes after all others, however short it is: europium comes from fusion long
  before a player can call down the meteor with its ore.
- **Lines.** The easiest way from an ore can hide the line that the pack has for it, such as monazite to samarium in 19
  steps. A few more searches back go only through purpose-made materials and set shorter ways aside, whichever gas or
  machine they take. An ore counts as the point of a way to its own metal, however much work the acids on it are:
  naquadah goes through nine steps that way. The best line that isn't listed yet comes second at worst.
- **Other machines.** The easiest step into the output's material can hide another one that takes the same: a reactor turns
  tungsten to osmium, and so does fusion with helium. Up to four more searches back leave out the steps known so far and
  look for machines that few players have early. They skip what a common machine does as well, what is put together, and
  ways that only go on from a material that turns into the output at once. The other ingredient may be the harder one
  then: helium plasma turns glowstone to sunnarium.
- **Late machines.** If the easiest way turns something into the output in a machine from past the middle of the game,
  another search leaves such machines out, and the list has both. The sooner one comes first if it costs at most a third
  more: a Quantum Force Transformer turns a prismarine shard to prismatic acid at once, but long before that a player can
  build the line through prismatic gas. Searches with an input sort their methods by the same rule.
- **What a way is about.** The last step that turns something else into the output's material says most about a way, as
  those after it only shape it. It makes no difference whether an ingot, a dust or the molten form was asked for.
- **Ways.** Sources whose ways put the same materials into that step share a button with the name and icon of the
  material, and the machine small in its corner, such as the fusion of molten cobalt for rubidium. A second row shows
  the sources that it is made from. A single source has its own name on the button. An ore that already has the output's
  material shows itself. One ore can be the source of several ways, and each of those goes by its material. Both rows
  show six at first. They are the choice of routes here, so the methods of the picked source aren't listed again.
- **Which route opens.** The search from a source gets the very line that put it on the list, and shows that first, even
  if the source has an easier way. A source is left out if that line needs a machine that few have early and costs too
  much to be listed, or only goes on from what the easier one makes.
- **What is left out.** Sources that only help. Water washes an ore but gives no metal, and coal turns iron to steel but
  can't do without the iron. The same goes for steps whose metal may be in something else: another ore, a bee's comb or
  a crop's leaf. The gas that melts an old motor down doesn't give its steel either. If the best way from an ore is like
  that, the next best is tried, up to three times. An ingredient helps if it weighs less than another one, but not if
  that is about as easy to make: so much takes iron that it weighs little, but steel is made of it all the same.
  Ways that only craft or unpack something go too, if any other one turns something into the output's material.
- **What always stays.** The ore of the output itself is listed however late it comes, but only as an ore that is dug up:
  what makes an ore from sand is no source of it.
- **What it does badly.** Assembled items such as circuits need many sources at once, so the first one says little.

The four pages load only when this is used.

## Limits

| Limit                      | Value                                                              |
| -------------------------- | ------------------------------------------------------------------ |
| Methods per target         | 6, then 15 and 30 with **Find more routes**                        |
| Variations of a method     | 10, then 25 and 50                                                 |
| Steps (**Up to**)          | 6, 12, 24 (default) or 32                                          |
| Recipes in one route       | 128. Larger ones show a message                                    |
| First search with extras   | 4,000 intermediates followed, or 60 ways found                     |
|                            | 12,000 intermediates while there is no route                       |
| Found, but worse           | A cost of 10 more than the best route, or half                     |
| Shown                      | A cost of 7 more, 17.5 and 35 with **Find more routes**            |
| Another method             | A third more and one step. No such limit with **Find more routes** |
| Histories per intermediate | Three times the requested routes                                   |

- **Find more routes** also raises the work limits. Found routes and the selected one stay, and **Stop looking** keeps them.
- Counts mean routes found so far. When the limit is reached without a route, the page says **Nothing found so far** and
  offers to keep looking.
- A route's recipes load when it is selected.
- **Routes** beside an item under **Also needs** starts over with that item as the only output. **Through** keeps the
  output and makes the item its intermediate, which shows the same line from another side. Back returns to the route.
- The steps read downward. From 1,000px width an overview of the route stays beside them.
- **The key step** has a diamond. It is the last step that turns something else into the output's material, such as
  the fusion that makes europium before it becomes an ingot and a dust. An ore already has its metal, so its own way
  has none. Neither have things that are only ground, repacked or put together, nor routes of one or two steps.

## What counts as a route

**Exact items.** The solver tells every material, isotope, NBT variant and fluid apart by its exact ID. Melting,
grinding or enriching are found as the recipes they are, also through forms in between.

**Research.** NEI shows an item beside what it is scanned for in a Research Station or Scanner. Nothing turns into the
other there, so these recipes lead nowhere, unless only a scanner gives the result.

**Accepted alternatives.** One member of an ore dictionary or ingredient group fills the input. It keeps its own
identity.

**Tools and catalysts.** An input that isn't consumed can't start a route. An output with zero chance can't continue
one.

**Borrowed items.** In the search with extras, each intermediate remembers which consumed inputs were borrowed.

- A borrowed item stays borrowed when a recipe gives it back.
- Unless more comes back than went in. Europium III oxide and one europium make oxide for three, so the other two come
  from the ore. The build finds such pairs of recipes from their amounts.
- A route never goes on with something that a borrowed ingredient becomes by itself, through any number of recipes with
  a single consumed input. What the emptied cell of a borrowed fluid can hold next doesn't count.
- Tools that aren't consumed don't count as borrowed.

**Made or borrowed.** An ingredient is made from what the route already has when that costs less than borrowing it. A
machine hull asks for steel plates, for example, and a route that starts with steel makes them.

**Example.** 2.9.0 has Molten Iron → Iron Ingot → Iron Dust with a Fluid Solidifier and a Macerator. The ingot mold is
listed as an extra. The strict search finds this route only if the mold is supplied.

Two wrong routes that tests keep out: Pu241 → borrowed and recovered tungsten → Pu239, and oil → lubricant → recovered
cell → diesel from outside.

## Which routes come first

A route's cost is counted in steps, and the search follows the cheapest routes first. An
odd route is still shown when it is the only way. `src/lib/finder/chainRelevance.ts` holds the weights and takes
every number from the graph:

| Cost               | What it means                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The machine        | One more step for each stage of the game that it is behind the first machines, three after stage 5. Only the latest machine of a route counts fully, the others half: who has a flotation cell has a mill |
| The power          | Two more steps for each voltage tier of a recipe after LuV, as if its machine came that late. Lower tiers are free: they follow each other quickly, and no player goes through bricks to save one         |
| Going on as a hub  | Grows with the recipes that take an intermediate and the materials that give it, such as oxygen                                                                                                           |
| The carried share  | Grows when ingredients from outside outweigh what the route carries. Rarely used items weigh more                                                                                                         |
| Outside ingredient | Grows with the effort to make it: the steps and machines from raw materials                                                                                                                               |
| Low yield          | One more step each time it halves: 3.3 for a chance of 10%, 2 for a small pile, 3.2 for a tiny one                                                                                                        |

- The toll for a hub applies when a route _continues_ as it. Oxygen that joins a step from outside is a cheap
  ingredient.
- Changing the form of a material, such as grinding an ingot, has no toll. Items that recipes turn into each other and
  back are one material. So are those that the ore dictionary names after it, whichever mod they are from, such as
  `o:dustTinyIron` and `o:plateIron`. What such names begin with counts as a form if at least 12 materials have it.
  `src/lib/finder/chainMaterials.ts` works this out, along with the stages of an ore, the cells and the piles.
- Any step costs 1.15, so of two ways that cost about the same the shorter one is first.
- A reverse search from the target first works out the least cost from every item. It drops directions that can't arrive
  within the step limit and guides the search.
- Taking an item apart into Thaumcraft aspects can end a route but not carry it on. Nearly every item has the common
  ones, so what follows has nothing to do with the start.
- Tricks cost 4 more steps. One is to swap something for another of its kind: any basic circuit makes a programmed circuit,
  which turns back into a plain one. Another is to recycle an item that the route just made: a cell takes one steel but always melts to
  two tin, a wand of iron is ground to iron and wood, and a bucket gives back its iron. NEI has categories of its own for
  recipes that recycle. Grinding an ingot is in them too, so only what gives another material than the item itself counts.
  The last trick is to go on with what fills a cell that the route made. The recipes are real, so steel to tin does show
  the cell, but nobody who looks for a machine hull means that.
- A route that goes on as something the ground is made of, such as sand, stone or water, no longer needs its start. Dirt
  gives sand, sand gives stone dust and that gives bauxite, but nobody needs dirt for it. The dust of such ground counts
  too for a start that isn't ground itself, because nearly every ore gives stone dust. Such a route waits for
  **Find more routes** while there is one that does need the start, unless it is simpler by a cost of more than 4. The search
  itself doesn't count this, so it is still found when there is no other.
- When even the best route costs 19 steps or more, not counting how late its machines come, the page says that only
  far-fetched routes were found. It still shows them, because long crafting chains can cost as much.
  It doesn't say so of a line that goes on from something it also needs, which is as long as both parts.
- A cell counts as the fluid in it, both for how common it is and for what a route goes through. A cell of sulfuric acid
  is no better link between two lines than the acid. Containers are the items that hold at least three fluids, so a dust
  that gives back the oxygen that went into it isn't one.

### Which routes are listed

- One route stands for each way: the materials it goes through and the ingredients it takes. The machines that do the
  same step are buttons above its recipe, and one switches the step to that machine's recipe. Each one gives all that
  the later steps take from it. A cell counts as the fluid in it there: a Large Chemical Reactor takes the place of a
  Chemical Reactor that takes or makes the same in cells. Buttons name the fluid too. Machines after stage 5 are left
  out when the step has an earlier one. A detour through a rod or a block isn't another way either, even if it takes
  water to cut the block.
- Each further route is chosen for its cost and for how little its materials overlap with the routes before it. One that
  differs in a single material, or goes through all materials of a shown route, counts as a repeat, and every further
  repeat of one way costs more.
- Where a route asks for its main ingredient and another one makes that from the start, the whole line comes first. The
  main ingredient is one that weighs over three times what the route brings.
- A second search goes only through purpose-made materials, those that turn into at most 3 different things. A step that
  several machines can do counts once, and packing something into piles or its aspects don't count. What it finds are
  the lines that the pack was built around, such as monazite to europium in 16 steps. A line goes through at least 5
  materials, with all stages of an ore as one, and never comes back to what it started from, except to end as the metal
  of its own ore. The best one is second at worst, unless it costs over 2.5 times as much as the first route.
- Routes are sorted into methods, and the page lets the player pick a method first. Its other routes are variations that
  the arrows go through. `src/lib/finder/chainMethods.ts` takes a route for a variation of a shown one when it shares two
  thirds of the longer way, when one goes through all that the other does (at least two materials or half the way), or
  when it borrows what the other makes. One that goes on for over twice as long after the other is done only shares its
  beginning, and is a method of its own. All stages of an ore count as one material here, and so do those of a cracked
  fuel.
- If the first variation of a method takes a machine or power from after stage 5 and another one comes sooner, that one
  changes places with it. Netherite scrap turns brittle in one step at UV, but at LuV it goes through a seed.
- A method is named by the last material that all its variations go through and the fewest other methods do. Stages of
  an ore, such as a purified pile, only count if there is nothing else. With nothing in between, it is named by what
  the machine that makes the target's material takes. A single step from an input that the player picked goes by the machine's name and icon. Otherwise its icon is that material, with the machine that makes the target's material
  small in the corner unless all methods share it.
- The list ends when the next route, counting its repeats, falls 7 behind the first. Often that leaves one route, because
  a line in the game mostly has one way that anyone uses. **Find more routes** goes further.
- Another method has less room: at first it may only cost one step and a third more than the first one. Charcoal to carbon takes two steps, so a
  way through soda ash isn't worth a look, but for a platinum line of ten steps the Quantum Force Transformer is. Only its
  own cost counts there, not what it shares with others.
- What itself comes after stage 5 may have a later machine for it, such as the plasma forge (DTPF) for infinity. Its
  lateness then says nothing against it. `laterFor` in `chainRelevance.ts` tells these machines, and the best route
  through each is a method of its own behind the others. It may fall 7 behind the first one, with the cost of coming
  late left out for both. The ways without an input get them too, if they cost at most one step and a third more by
  that count. Machines that put parts together or only melt a dust don't count.

### Where the code is

All of it is in `src/lib/finder/`, and all of it but the search itself is shared by searches with and without an input.

| File                                        | What it does                                                           |
| ------------------------------------------- | ---------------------------------------------------------------------- |
| `chainMaterials.ts`                         | Which items are the same material, a stage of an ore, a cell or a pile |
| `chainRelevance.ts`                         | The weights, and what they need to know about each item and recipe     |
| `chainStages.ts`                            | How late in the game each item is within reach                         |
| `recipeChainAhead.ts`                       | The search back from the target, for the cheapest way from every item  |
| `recipeChainExtras.ts`, `chainRoute.ts`     | The search from an input, and what can be said of a single route       |
| `chainRanking.ts`, `chainMethods.ts`        | Which routes are shown, in which order and under which method          |
| `chainSources.ts`, `chainSurvey.ts`         | What the world gives, and when                                         |
| `recipeChainSources.ts`, `chainWayJudge.ts` | The search without an input, and what a way from a source is about     |
| `chainAsides.ts`                            | What bees, crops, mobs, trades and machines without inputs add         |
| `chainSourceWays.ts`                        | Which sources are listed, and which of them share a button             |

`src/lib/generated/machineStages.ts` says when each machine is available. `npm run build:machine-stages` works it out
from the newest dataset: a machine's stage follows from the parts that its cheapest recipe needs. Run it after an
export that adds machines or moves them. A machine it doesn't know counts as a first one.

### Checking a change

```sh
npx tsx tools/chain-benchmark/run.ts --split dev --out before.json
```

The benchmark runs 351 queries and prints the routes with what they need from outside. A quarter are what players searched for. `supplies.ts` asks where to get what the lines on the wiki take,
such as hydrogen or saltpeter, because that is where a player can choose. `cases.ts` says what the player wants from each one. The count at the end uses the patterns in
`accepts.ts`, which are coarse, so read the routes that changed too. `--solver` runs another checkout's solver and
`--weights '{"stage": 0}'` switches one cost off. Work with `dev`, and run `holdout` once at the end. It stops being a
holdout when changes are made because of it.

## The index

The graph is the `chains` part of the [dataset store](dataset-store.md): the inputs, outputs and tools of every recipe,
and the members of every group. It is made from the hash-checked recipe, group and goods files. Unknown
references, duplicate recipes, wrong amounts or chances, and missing recipes stop the build.

The `chances` part lists the recipes that give something only now and then. A copy downloaded before it existed works
without it, and then every output counts fully. The `gains` part lists the pairs of recipes that multiply an ingredient
and is just as optional, and so is `recycling`, the recipes that NEI lists as recycling. Without it, the macerator, the
arc furnace and the fluid extractor count as recycling everything. The optional `voltages` part has the voltage tier of
every recipe. Without it, only the machines tell how late a recipe comes.

## In the browser

- The index loads once a start and a target are set. A dataset download includes it.
- One worker unpacks it, builds the graph and searches. Later searches reuse the graph.
- A new query replaces the running one. Leaving or clearing the page stops it.
- Every step shown is read from its original recipe record.

Unit tests cover form changes, exact items, alternatives, cycles, branches, step limits, cancelling, index checks, a
graph with 18 routes that must all be found with 50 requested, how routes sort into methods, strict search beyond five alternatives, and each cost
above on a small graph. Browser tests
cover the iron route, strict mode, graph reuse, refresh, shared links, phones and clearing.
