# NYC Climate Fine Eraser

Type any NYC address, see the climate fine coming in 2030, and get an AI plan to erase it, on a 3D map of the city.

![The app on Lower Manhattan: buildings over their 2030 limit glow red, tagged with their yearly fine](docs/assets/app/overview.jpg)

Built for the **Concrete Canoe × OpenAI Student Collective Sustainability Hackday** (Software track), Dec 5, 2026.

1. **Search** an NYC address or click a building in the 3D city.
2. **X-ray**: the app pulls the building's LL84 energy and water filing from NYC Open Data.
3. **Fine**: it compares emissions to the building's Local Law 97 limit and calculates the yearly fine at $268 per ton over, for today's limits and the stricter 2030 limits.
4. **Fix**: an AI picks upgrades (heat pumps, LED lighting, insulation, solar, low-flow fixtures) from a fixed table; the code calculates every cost, CO₂ cut, water saving and payback.
5. **Watch it drop**: toggle upgrades; the fine counter falls and the building turns from red to green.
6. **Tenant impact**: the fine per apartment per month.
7. **Board memo**: one click writes a one-page plan for the owner or co-op board from the app's own figures, pointing to [NYC Accelerator](https://accelerator.nyc/), the city's free LL97 help program.

| 370 Jay St: $317k a year from 2030 | After the AI plan: fine erased | One-click board memo |
| --- | --- | --- |
| ![370 Jay St selected, outlined in red, with its $317,423 yearly 2030 fine and the AI plan](docs/assets/app/fine.jpg) | ![The same building in green after Apply plan, with FINE ERASED](docs/assets/app/erased.jpg) | ![The board memo for 370 Jay St](docs/assets/app/memo.jpg) |

*Screenshots of the running app. The plan is a live AI plan; this memo is the built-in template, used when the AI is unavailable.*

**Who it's for:** building owners, property managers, co-op boards and universities, who today pay consultants to answer this.

## Run it

Requires Node.js 22.12+ and a WebGL2 browser.

```bash
npm ci
npm --prefix client ci
npm run dev
```

Open http://127.0.0.1:5219/. City tiles download on demand the first time you look at an area.

Optional `.env.local` in the project root (never commit it; `.gitignore` already excludes `.env*`):

```
GROQ_API_KEY=...               # tried first for AI upgrade picks (GROQ_MODEL to pin a model)
OPENAI_API_KEY=sk-...          # tried second (OPENAI_MODEL to pin a model)
GEMINI_API_KEY=...             # tried third (GEMINI_MODEL to pin a model)
VITE_NYC_APP_TOKEN=...         # NYC Open Data app token, avoids rate limits during a demo
```

With no key, or if every provider fails, upgrades are ranked by tons of CO₂ cut per dollar. On Vercel, set the same keys under Project Settings → Environment Variables.

The fine math lives in `client/src/explorer/ll97.js` (tests: `node --test client/tools/tests/ll97.mjs`). The AI route is `server/ll97-plan.mjs`; the panel is `client/src/explorer/ll97-panel.js`.

Figures are planning estimates from public data, not an engineering study. $268/ton is the legal maximum penalty.

## Demo buildings

The three **Try** buttons open real LL84 filings (report year 2025), saved in `client/src/explorer/ll97-demos.json` so they load instantly, even without NYC Open Data. Fines come from the app's own math in `ll97.js`; "plan" is the no-key fallback plan (the AI may pick differently).

| Building | Type | Fine now | Fine 2030 | What the plan does |
| --- | --- | --- | --- | --- |
| 370 Jay St (NYU), Brooklyn | College, 481,171 sq ft | $0 | ~$317k / yr | Five upgrades bring it to $0 (~$16M). |
| 35-43 84th St, Queens | Apartment co-op, 107 units | $0 | ~$80k / yr (~$62 per apartment per month) | Heat pumps alone bring it to $0 (~$2.9M). |
| 60 Broad Street, Manhattan | Office tower, 985,692 sq ft | $0 | ~$193k / yr | Four upgrades bring it to $0 (~$8.9M). |

Before demo day, check each against the city's LL97 Covered Buildings List (see the Article 321 note below) and open each one once so its map tiles are cached.

## Data notes and known gaps

- **Electricity units.** `electricity_use_grid_purchase` is kBtu; kWh is `electricity_use_grid_purchase_1`. `ll97.js` reads the kWh field first.
- **Duplicate and campus rows.** One address can have several filings for the same year. 223 Spring St has its own row and a "CAMPUS" parent row (twice the floor area, $0 fine); St. Regis has two rows with slightly different numbers. Make sure the panel picks the building's own row, not the campus total.
- **Several buildings per row.** About 3,200 rows in the 2025 data list several BINs separated by `;`. The panel's BIN lookup matches inside that list.
- **Mixed-use buildings.** The limit uses the largest use type × total floor area. LL97 actually sums each use's area × its own limit; `list_of_all_property_use` gives those areas, e.g. `Office (369742.0), Multifamily Housing (375698.0)`.
- **Article 321.** Buildings with more than 35% rent-regulated apartments, and some co-ops and affordable housing, follow a separate LL97 path (required upgrades instead of an emissions limit). The app doesn't check this yet; the city's Covered Buildings List shows each building's path.
- **2030 emission rates.** `COEFFICIENTS[2030]` uses a lower grid-electricity rate than 2024. Check it against the latest DOB rules and label 2030 results as estimates.
- **Apartment counts** come from LL84's `multifamily_housing_total`, so only multifamily filings get a per-apartment figure. PLUTO residential units would cover the rest.

## Sustainable Development Goals

| Goal | How the app hits it |
| --- | --- |
| **SDG 13** Climate action | Measures each building's emissions and plans how to cut them below the legal limit. |
| **SDG 7** Affordable and clean energy | Heat pumps, solar and efficient lighting cut energy use and move buildings off fossil fuels. |
| **SDG 11** Sustainable cities | Buildings are NYC's largest source of emissions; the app helps the city meet its own climate law. |
| **SDG 6** Clean water and sanitation | Water use and low-flow fixture upgrades cut each building's water use. |
| **SDG 1** No poverty | Per-apartment cost shows how fines and retrofits can hit renters and co-op owners. |
| **SDG 10** Reduced inequalities | Gives small co-ops and lower-income buildings the analysis wealthy owners pay consultants for. |
| **SDG 17** Partnerships for the goals | The board memo connects owners to the city's free help program and financing. |
| **SDG 3** Good health and well-being | The "cleaner air" badge appears when gas or oil boilers are replaced. |

Pitch three: it **cuts carbon** (SDG 13), **saves water** (SDG 6), and **protects tenants from the cost** (SDG 10).

## Pitch facts

- The fine is **$268 per ton of CO₂e** over a building's limit, charged every year the building is over.
- Most buildings met the first (2024) limits, so lead with **2030**, when limits roughly halve and the real fines start.
- Use a real example from the table above: a 430-unit Queens co-op facing ~$234k a year, about **$45 per apartment per month**.
- Free LL97 calculators already exist. What's new here: the whole city in 3D, an AI plan whose numbers come from a fixed table, and the cost per tenant.
- Don't claim offsets cost the same $268 per ton unless you have a source: LL97 caps offsets at a share of the limit, and renewable energy credits sell at market prices.

## Demo-day checklist

1. On the demo laptop, run `npm ci`, `npm --prefix client ci` and `npm run dev`; confirm the map loads.
2. Open each demo building once so its tiles are cached; don't search random addresses live.
3. Open each demo building with the keys set and check the panel says "AI plan" (hover it to see which model answered); without Wi-Fi it says "Recommended plan" and still works.
4. Keep API keys out of shared docs, slides and screenshots.

## Built on Valdrada

The 3D city is [Valdrada](https://github.com/mkturkcan/valdrada) v0.7.1 by Mehmet Kerem Turkcan (MIT), a digital twin of New York compiled from public records. This app uses its lightweight explorer viewer with Valdrada's building tiles, streamed from Hugging Face. The full simulator, Python API and Unreal Engine client are still in this repository; [VALDRADA.md](VALDRADA.md) has their documentation.

- **Code:** MIT ([LICENSE](LICENSE)). **Documentation and figures:** CC BY 4.0.
- **Compiled city:** ODbL 1.0, because it contains data derived from OpenStreetMap; images rendered from it need the attribution "© OpenStreetMap contributors".
- [LICENSING.md](LICENSING.md) gives the licence of every component, [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) the required attributions, and [client/DATA_SOURCES.md](client/DATA_SOURCES.md) every source dataset.

If you use Valdrada, the compiled city or imagery rendered with it, please cite Valdrada itself:

```bibtex
@software{turkcan2026valdrada,
  author  = {Turkcan, Mehmet Kerem},
  title   = {{Valdrada}: a real-data, real-time digital twin of New York City},
  year    = {2026},
  version = {0.7.1},
  url     = {https://github.com/mkturkcan/valdrada}
}
```
