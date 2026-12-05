# LL97 Climate Fine Eraser

> Type any NYC address, see the climate fine coming in 2030, and get an AI plan to erase it.

Built for the **Concrete Canoe × OpenAI Student Collective Sustainability Hackday** (Software track), Dec 5, 2026.

## The idea

A web app that shows any NYC building owner how much they'll owe in climate fines under [Local Law 97](https://www.nyc.gov/site/sustainablebuildings/ll97/local-law-97.page), and how to bring that number to zero.

1. **Search**: type a NYC building address.
2. **X-ray**: pull the building's real energy, emissions and water data from NYC Open Data (LL84 benchmarking, the yearly figures every large building must report to the city).
3. **Fine**: compare the building's emissions to its legal limit and calculate the yearly fine at **$268 per ton** over the limit, today and under the stricter 2030 limits.
4. **Fix**: an AI agent reads the building's profile and picks the best upgrades (heat pumps, LED lighting, insulation, solar, low-flow water fixtures). Each upgrade shows its cost, CO₂ cut, water saved and payback time, calculated from a fixed table so the numbers are grounded.
5. **Watch it drop**: toggle upgrades on and the red fine counter falls toward $0 live.
6. **Tenant impact**: show the fine as a cost per apartment per month.
7. **Board memo**: one click and the AI writes a one-page plan for the owner or co-op board, with next steps and a pointer to [NYC Accelerator](https://accelerator.nyc/), the city's free help program.

**Who it's for:** building owners, property managers, co-op boards and universities, who today pay consultants to answer this.

## Sustainable Development Goals

| Goal | How the app hits it |
| --- | --- |
| **SDG 13** Climate action | Measures each building's emissions and plans how to cut them below the legal limit. |
| **SDG 7** Affordable and clean energy | Heat pumps, solar and efficient lighting cut energy use and move buildings off fossil fuels. |
| **SDG 11** Sustainable cities | Buildings are NYC's largest source of emissions; the app helps the city meet its own climate law. |
| **SDG 6** Clean water and sanitation | Water score and low-flow fixture upgrades cut each building's water use. |
| **SDG 1** No poverty | Per-apartment cost shows how fines and retrofits can hit renters and co-op owners. |
| **SDG 10** Reduced inequalities | Gives small co-ops and lower-income buildings the analysis wealthy owners pay consultants for. |
| **SDG 17** Partnerships for the goals | The board memo connects private owners to the city's free help program. |
| **SDG 3** Good health and well-being | *(if the badge ships)* Replacing gas and oil boilers means cleaner air for residents. |

Pitch three: it **cuts carbon** (SDG 13), **saves water** (SDG 6), and **protects tenants from the cost** (SDG 10).

## Features

**Core (build first):** search → building data → 2024 and 2030 fine → AI upgrade plan → toggles with the fine counter dropping.

| Add-on | Goals | Time |
| --- | --- | --- |
| Water score + low-flow fixtures (water data is already in the dataset) | SDG 6 | ~20 min |
| Fine per apartment per month | SDG 1, 10 | ~15 min |
| AI-written board memo | SDG 17 | ~30 min |
| "Cleaner air" badge when a gas boiler is replaced | SDG 3 | ~10 min |

If time runs short, ship the core plus the water score only.

## Key facts for the pitch

- The fine is **$268 per ton of CO₂** over a building's limit, charged every year the building is over.
- Buying the city's offset certificates costs the same $268 per ton, so it moves the bill without shrinking it.
- Most buildings passed the first compliance year, so lead with the **2030 limits**, where the real fines are.
- Example of the stakes: one Queens co-op faces about **$500,000 a year in 2030**, roughly $50 per month per tenant.

## Build notes

- Pick 3–4 demo buildings in advance that go over the 2030 limit; include 370 Jay St if it's in the data. Don't demo random addresses live.
- **AI chooses, code calculates:** keep a fixed table of upgrades (typical % emissions cut, cost per sq ft). The model picks and explains; the code does the math.
- **Limit math:** main property type × floor area × the city's limit for that type. Label it "estimate" and skip mixed-use buildings.

## Timeline (about 3 hours)

1. **45 min**: download NYC Open Data benchmarking data (LL84) for demo buildings plus emissions limits for 5–6 property types; hardcode if the API is slow.
2. **1 hour**: address search → building card → fines → one AI call returning the plan as JSON.
3. **45 min**: upgrade toggles and the animated fine counter.
4. **Last 30 min**: stop coding and rehearse the 3-minute pitch.

## Starting codebase

This repo starts from an interactive NYC building explorer built on [Valdrada](https://github.com/mkturkcan/valdrada) v0.7.1, a city-scale digital twin of New York City by Mehmet Kerem Turkcan (MIT license).

- [EXPLORER.md](EXPLORER.md): setup and controls for the building explorer.
- [VALDRADA.md](VALDRADA.md): the Valdrada overview, data sources and links.
- [LICENSE](LICENSE), [LICENSING.md](LICENSING.md) and [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md): licenses and credits for the code, data, fonts and models.

Quick start: `npm ci`, `npm --prefix client ci`, then `npm run dev`.
