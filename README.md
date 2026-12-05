# NYC Climate Fine Eraser

Type any NYC address, see the climate fine coming in 2030, and get an AI plan to erase it, on a 3D map of the city.

Built for the **Concrete Canoe × OpenAI Student Collective Sustainability Hackday** (Software track), Dec 5, 2026.

1. **Search** an NYC address or click a building in the 3D city.
2. **X-ray**: the app pulls the building's LL84 energy and water filing from NYC Open Data.
3. **Fine**: it compares emissions to the building's Local Law 97 limit and calculates the yearly fine at $268 per ton over, for today's limits and the stricter 2030 limits.
4. **Fix**: an AI picks upgrades (heat pumps, LED lighting, insulation, solar, low-flow fixtures) from a fixed table; the code calculates every cost, CO₂ cut, water saving and payback.
5. **Watch it drop**: toggle upgrades; the fine counter falls and the building turns from red to green.
6. **Tenant impact**: the fine per apartment per month.
7. **Board memo** *(not built yet)*: one click writes a one-page plan for the owner or co-op board, pointing to [NYC Accelerator](https://accelerator.nyc/) and financing such as NYC PACE, NYSERDA and Con Edison clean heat rebates.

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

All four are real LL84 filings (report year 2025). The fines come from the app's own math in `ll97.js`; "plan" is the no-key fallback plan.

| Building | Type | Fine now | Fine 2030 | What the plan does |
| --- | --- | --- | --- | --- |
| 370 Jay St (NYU), Brooklyn | College | $0 | ~$317k / yr | Five upgrades bring it to $0 (~$16M). |
| Forest Hills MHA, 108-53 62nd Dr, Queens | Apartments, 430 units | $0 | ~$234k / yr (~$45 per apartment per month) | Heat pumps alone bring it to $0 (~$10M). |
| 223 Spring St, Manhattan | Office | ~$23k / yr | ~$173k / yr | All seven upgrades still leave ~$40k: shows the table's limits. |
| St. Regis, 2 E 55th St, Manhattan | Hotel | $0 | ~$290–300k / yr | Four upgrades bring it to $0 (~$13M). |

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
3. Click "plan" on each demo building with the keys set, so you know which provider answers; without Wi-Fi the rule-based plan still works.
4. Keep API keys out of shared docs, slides and screenshots.

The 3D city is [Valdrada](https://github.com/mkturkcan/valdrada) v0.7.1 (MIT), described below.

---

# Valdrada

Valdrada is a city-scale digital twin of New York City compiled from
public municipal records. It combines a
real-time WebGL2 renderer, lane-level traffic and pedestrian simulation, pixel-exact perception ground truth and a
client–server API modelled on CARLA. It is intended for synthetic data generation, closed-loop scenario simulation and
streetscape studies in which every modelled element can be traced to a public record.

| | |
|---|---|
| Coverage | All five boroughs: Manhattan, the Bronx, Brooklyn, Queens and Staten Island, 1,085,937 buildings in 3,532 tiles of 512 m and 261 far tiles of 2,048 m |
| Buildings | Every footprint of NYC Building Footprints, gap-filled from OpenStreetMap and joined to PLUTO (use, class, floors, year) and to facade-inspection filings (wall material); facade typologies with procedural architectural detail; landmarks with dedicated models |
| Streets | NYC Street Centerline (CSCL): widths, lane counts, direction, speed limits and grade separation become the carriageway, kerbs, sidewalks, markings and a routable lane graph |
| Street furniture | Street trees, hydrants, bus shelters, LinkNYC kiosks, bicycle racks and subway entrances placed from their records; signals at junctions derived from the street network; lamps, signage and street furniture generated along the kerbs |
| Areas modelled in detail | 125th Street from Twelfth Avenue to the Harlem River: facades, storefront signs, street furniture and street life, the Riverside Drive and Manhattan Valley viaducts, the Park Avenue Viaduct, the 1 train's 125th Street station and the bridge approaches at the Harlem River. Central Park: relief, water bodies, 16,951 trees in 33 species groups, bridges, Bethesda Terrace, Belvedere Castle and the other landmarks. Hunters Point's waterfront, Times Square, Bryant Park and Columbia's Morningside campus. Midtown's towers rebuilt near the camera by a tower kit, among them 111 West 57th and 53 West 53rd. The Metropolitan Museum of Art, the American Museum of Natural History with the Rose Center and the Gilder Center, and the Guggenheim on their footprints. The Statue of Liberty on Liberty Island |
| Streaming | Binary tiles streamed around the camera at full detail, with coarser far-field tiles beyond |
| Simulation | IDM car following on the lane graph with signal phases and turn planning; pedestrians on the sidewalk graph with signal-aware crossings; vehicles of the NYC fleet: taxis, private cars, MTA buses on their routes, school buses, police, postal, sanitation and delivery vehicles, vans, box trucks and emergency vehicles; the 1 train on the Manhattan Valley viaduct and Metro-North on the Park Avenue tracks |
| Sensors | RGB; semantic segmentation (Cityscapes-compatible classes); instance segmentation with visible and amodal boxes, occlusion ratios and 3D poses; metric depth |
| Interfaces | Interactive browser client; simulation server with a TCP API and a Python client (synchronous stepping, actor control, sensors, map queries); export of a recorded take to OpenUSD, rendered offline in Blender Cycles and Unreal Engine 5; the whole city built into Unreal Engine 5 once, for shots that need only their take and their render; a packaged Unreal Engine 5 renderer for the simulation server and its Python API |

Links:

- Documentation: <https://mkturkcan.github.io/valdrada/>
- Videos: <https://mkturkcan.github.io/valdrada/media/>
- Demo in the browser (WebGL2): <https://huggingface.co/spaces/mehmetkeremturkcan/valdrada>
- Compiled city, models and textures: <https://huggingface.co/datasets/mehmetkeremturkcan/valdrada>
- Simulation server for Windows x64, compiled city included: <https://github.com/mkturkcan/valdrada/releases>
- Unreal Engine 5 client for Linux x86-64: <https://mkturkcan.github.io/valdrada/ue-client/>

## How it works

![From public records to ground truth: records, compiled tiles, the real-time render and its labels for one block of Harlem](docs/assets/figures/pipeline.jpg)

A Node.js compiler reads the city's records and writes binary tiles. Building footprints are joined to tax lots and
facade filings and classified into facade typologies. Street centrelines become carriageways, kerbs, crosswalks, lane
paint and the lane and sidewalk graphs. The client streams the tiles around the camera, dresses the facades, simulates
vehicles and pedestrians, and renders every frame together with its labels.

The same city renders in three engines. The three.js client is where the city is authored and simulated; a recorded
take of a camera path is exported to OpenUSD, and Blender Cycles and Unreal Engine 5 render that export with the same
geometry, traffic, trees and light, each with its own materials for the families it supports. The documentation
describes the design ([One city, three renderers](https://mkturkcan.github.io/valdrada/architecture/)) and takes
one shot through each offline renderer ([Blender Cycles](https://mkturkcan.github.io/valdrada/blender-cycles/),
[Unreal Engine 5](https://mkturkcan.github.io/valdrada/unreal/)). For Unreal, the whole city can also be built once:
every 128 m cell is baked by the client into a table of kit instances and its own meshes, imported by 1 km block over a
shared material library, and a shot is a cut of that build
([The whole city](https://mkturkcan.github.io/valdrada/unreal/#the-whole-city)).

## Quick start

**Binary release (Windows x64).** Download `Valdrada-<version>-win64.zip` and `Valdrada-<version>-win64-tiles.zip`
from Releases (the server, and the compiled city's tiles), and since 0.6.0 `-terrain1.zip` and `-terrain2.zip` for the
measured ground; extract them into the same folder, start the server and run an example:

```
StartServer.bat
pip install PythonAPI/dist/valdrada-0.1.0-py3-none-any.whl
python PythonAPI/examples/intersection_120_amsterdam.py
```

**From source.** See [BUILDING.md](BUILDING.md). In short:

```
npm install && (cd client && npm install)
# binary banks (tiles, models, textures): download, or compile the tiles (BUILDING.md)
hf download mehmetkeremturkcan/valdrada --repo-type dataset --revision v0.7.1 \
    --include "Content/tiles/*" --include "Content/models/*" --include "Content/textures/*" --local-dir .cache/hf
mv .cache/hf/Content/tiles .cache/hf/Content/models .cache/hf/Content/textures client/public/
cd client && npm run dev        # http://127.0.0.1:5219
```

## Python API

```python
import valdrada
from valdrada import Location, Rotation, Transform

client = valdrada.Client("127.0.0.1", 2000)
world = client.get_world()
world.apply_settings(valdrada.WorldSettings(synchronous_mode=True, fixed_delta_seconds=0.05))

# tiles stream around the spectator: place it, then wait for the area to load
m = world.get_map()
here = m.geolocation_to_location(40.80955, -73.95905)            # W 120th St & Amsterdam Ave
world.get_spectator().set_transform(Transform(here + Location(-40, -40, 35), Rotation(pitch=-30, yaw=45)))
world.wait_until_loaded()

lib = world.get_blueprint_library()
junction = m.get_junctions(center=here, radius=60)[0]
taxi = world.spawn_actor(lib.find("vehicle.taxi2"), m.get_spawn_points(center=junction.location, radius=90)[0])
taxi.set_autopilot(True, route=["straight", "right"])

# instance segmentation with per-object labels (visible and amodal boxes, occlusion, 3D pose), behind the taxi
bp = lib.find("sensor.camera.instance_segmentation")
bp.set_attribute("amodal", 8)                    # amodal box and occlusion for the 8 largest objects
cam = world.spawn_actor(bp, Transform(Location(-6.5, 0, 3.0), Rotation(pitch=-12)), attach_to=taxi)
cam.listen(lambda image: print(image.frame, [(l.class_name, l.bbox, l.occlusion) for l in image.labels]))

for _ in range(100):
    world.tick()
```

Frames are ENU metres (x east, y north, z up); attachment offsets are x forward, y left, z up. The
[tutorials](https://mkturkcan.github.io/valdrada/tutorials/) go from a first connection to a recorded dataset, with
one script per step in [PythonAPI/examples/tutorials/](PythonAPI/examples/tutorials/). The full reference is in
[docs/api/python_api.md](docs/api/python_api.md); the language-independent wire protocol is in
[docs/api/protocol.md](docs/api/protocol.md).

![RGB, semantic segmentation, instance segmentation with visible and amodal boxes, and depth for one step at W 120th St and Amsterdam Ave](docs/assets/figures/sensors.jpg)

## Unreal Engine 5 client

ValdradaUE is Valdrada with an Unreal Engine 5 renderer, packaged so that it runs without compiling anything. A
launcher starts the headless core (the simulation and the Python API on port 2000) and the renderer connected to it;
the Python code above runs against it unchanged.

```bash
curl -LO https://github.com/mkturkcan/valdrada/releases/download/v0.7.1/fetch_valdrada_ue.py
python3 fetch_valdrada_ue.py --version 0.7.1   # downloads, checks and assembles the release for this system
./ValdradaUE.sh                                # Windows: ValdradaUE.bat
```

The [guide](https://mkturkcan.github.io/valdrada/ue-client/) gives the requirements, the options and what the
renderer serves so far; [building it from source](https://mkturkcan.github.io/valdrada/ue-client-build/) covers the
engine, the city's content, cooking, chunking and publishing on Linux and Windows. The renderer is distributed under
the Unreal Engine End User License Agreement; the repository's code stays MIT.
Release 0.7.1 provides the Linux x86-64 build (35 files, 35.3 GB to download, 52.9 GB installed) with four graphics
tiers (`--quality low`, `medium`, `high` or `cinematic`). The Windows x64 build is made from source as the build guide
describes.

## Coverage

![Every building of the five boroughs shaded by height, with the tile grid and the streaming radii around a camera in Harlem](docs/assets/figures/coverage.jpg)

## Architecture and repository layout

![Public records are compiled into binary tiles; the client streams, simulates and renders them inside the simulation server, which the Python API drives over TCP](docs/assets/figures/architecture.png)

```
client/            renderer, simulation and perception client (three.js, Vite)
  src/                  engine, streaming, materials, traffic, pedestrians, perception, API bridge
  tools/pipeline/       city compiler: NYC Open Data -> binary tiles
  tools/ar34/export/    take export to OpenUSD; the Blender Cycles and Unreal Engine 5 renderers
  src/lod/              the persistent skyline tier (?lod16=1)
  tools/                asset builders (vehicles, trees, vegetation, materials, Central Park), tile probes and audits
  public/               LUTs, fonts, data; tiles, models and textures are downloaded (BUILDING.md)
src/                    building-generator library shared with the client (@nyc alias); index.html is its demo
core/                   the simulation core shared by the client and the headless tools: streaming, fleet, takes
server/                 simulation server (Electron): TCP API, content serving, release builder
ue_client/              ValdradaUE: the Unreal Engine 5 renderer client (project, plugins) and its packaging and release scripts
PythonAPI/              `valdrada` Python client, examples
space/                  the Hugging Face Space: static server for the dataset's Content/
tools/                  figures, web packaging, headless rendering, film recorder and render QA, perception export, asset build scripts
  ue/                   the whole city in Unreal Engine 5: the city build, the material library, the cell actor plugin, render_take
  cells/ lod/ core/     the cell baker and export, the far levels and backdrop, the take and actor tools
docs/                   documentation site, API reference, wire protocol, rendering techniques, building typologies
```

## Gallery

![Six frames from the simulator: Fifth Avenue, 125th Street, Times Square at night, Harlem brownstones, Williamsburg in the rain and Columbia's Low Library](docs/assets/figures/gallery.jpg)

The figures in this README are generated by `tools/figures/` from renders of the simulator and from the compiled tiles;
the architecture diagram is a draw.io file in `docs/assets/figures/src/`.

## Licensing

- **Code:** MIT ([LICENSE](LICENSE)).
- **Documentation and figures:** CC BY 4.0.
- **Compiled city:** ODbL 1.0, because it contains data derived from OpenStreetMap. Images and labels rendered from it
  may be used under any terms with the attribution "© OpenStreetMap contributors".
- **Vehicle, prop and pedestrian models:** CC BY 4.0, from the CARLA Simulator; the Rocketbox pedestrian set
  (`models/peds24/rb27/`) is MIT, from the Microsoft Rocketbox Avatar Library. The NYC buses, service and delivery
  vehicles and the street trees are original models (CC BY 4.0); two vehicle bodies, the Angel of the Waters and the
  Statue of Liberty derive from CC BY 4.0 scans and models credited in ACKNOWLEDGEMENTS.md.
- **Textures and skies:** CC0, from Poly Haven and ambientCG. **Typefaces:** SIL OFL 1.1 and Apache 2.0.
- **Unreal Engine 5 client:** the source in `ue_client/` is MIT; the packaged renderer is built with Unreal Engine and
  distributed in object code under the Unreal Engine End User License Agreement.

The photoreal pedestrians contain components created with Epic Games' MetaHuman. The MetaHuman licence does not allow
using MetaHuman characters to build or enhance a database or to train or test AI models. For datasets, training and
evaluation, start the server with `--pedestrians procedural`, which uses the built-in procedural pedestrians instead.

[LICENSING.md](LICENSING.md) gives the licence of every component, including the MetaHuman notice.
[ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md) lists the required attributions, and
[client/DATA_SOURCES.md](client/DATA_SOURCES.md) documents every source dataset.

## Citation

Valdrada is developed and maintained by Mehmet Kerem Turkcan. If you use Valdrada, the compiled city or imagery
rendered with it, please cite Valdrada itself:

```bibtex
@software{turkcan2026valdrada,
  author  = {Turkcan, Mehmet Kerem},
  title   = {{Valdrada}: a real-data, real-time digital twin of New York City},
  year    = {2026},
  version = {0.7.1},
  url     = {https://github.com/mkturkcan/valdrada}
}
```
