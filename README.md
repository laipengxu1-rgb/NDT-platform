# NDT · Hong Kong after dark

**Which lights should stay on after midnight?** A restaurant still has customers. Across the street, a resident shuts the curtains against a bright screen. Can the city reduce light reaching homes while keeping streets and shops lit?

The Nighttime Digital Twin (NDT) connects lighting sources to outdoor window exposure and route illuminance. Explore the Hong Kong baseline, then test how a change affects people and places on both sides of a selected boundary.

> **NTL data are restricted.** Any use of this project's nighttime light (NTL) data beyond viewing the demonstration requires **prior written permission from the NDT project team**, including academic and non-commercial use. Contact the repository maintainer with the subject **NTL permission request**. Public visibility and downloadable files do not confer reuse rights.
>
> 除正常浏览演示外，使用本项目提供的夜间灯光（NTL）数据或其衍生成果，须事先取得 NDT 项目团队的书面许可。学术及非商业用途同样适用。

## Try a scenario

For a first comparison, choose a study area on the cover, then **Try switching off video screens**. The model sets the area's controllable video screens to zero from 00:00 to 06:00. Every other light stays at baseline. Select **Find affected homes** to visit a likely residential window, starting with the largest modelled drop of at least 0.01 lx. **Trace video screen** links to the adjustable screen with the largest baseline contribution at that window. Change its output and click the window reading to return. Compare **Baseline**, **Proposal** and **Change** on the **Windows** and **Routes** layers. Energy is estimated for the whole night. The illustrated waterfront is fictional. The results refer to the selected study area.

## Explore the atlas and design a plan

1. Choose **Explore Hong Kong** for the baseline across 18 districts, or **Start simulation** to work in Tsim Sha Tsui, Jordan, Causeway Bay or Wan Chai.
2. In the atlas, open the Tsim Sha Tsui example and choose **Simulate selection**. Reduce the selected lights to 50% and compare changes inside and outside the box.
3. Compare window exposure, activity-weighted route lighting, retained commercial lighting and energy estimates. Use **Plan files** to save settings or compare a plan from an authorised participant.
4. Return to the map for the window comparison. CSV exports are subject to the [limited demonstration licence](LICENSE).

## Coverage and limits

The atlas includes 1,406,413 modelled baseline window readings and 226,567 mapped light sources. Interactive lighting changes are available within four 460 m × 460 m study areas. Citywide statistics stay at baseline. Estimates use precomputed contributions, local geometry and adjustable assumptions. The SDGSAT-1 display layer provides map context and is separate from modelled illuminance in lux. The thresholds are scenario parameters. No safety, compliance, individual activity or indoor exposure conclusion should be inferred.

## Run the static site

Use a current desktop browser with WebGL 2 and the Compression Streams API. Serve this folder over HTTP, for example with `python -m http.server 8000 --bind 127.0.0.1`, then open [the local demo](http://127.0.0.1:8000/). Opening HTML directly from a file manager will prevent module and data loading.

For an authorised GitHub Pages deployment, publish the **contents of this directory** at the repository root. Keep `.nojekyll`. Choose **Settings → Pages → Deploy from a branch → main → /(root)**. No build step, API key, package installation or database is required. All site assets can be downloaded by anyone who can access them. Verify release permissions before granting access.

- `index.html` opens the four 3D neighbourhoods and `atlas.html` opens the citywide 2D atlas.
- `data/` and `atlas/` hold browser-ready scene geometry, display layers, lookup tables and model outputs. Files ending in `.ndt` are gzip-compressed for transfer. Compression provides no access control.
- The atlas shows building outlines. Each neighbourhood uses local 3D building meshes, surrounding blocks, window geometry and adjustable transparency. There is no shared online discussion server. Plan JSON files are handled on the device.

## Permissions and acknowledgements

Read the [licence](LICENSE), [data and software notices](NOTICE.md) and [bilingual visitor notice](terms.html). Third-party licences and independent rights remain in effect. To request permission, send the maintainer the layer, area, purpose, duration and planned outputs. Avoid confidential details in public issues. Wait for written approval.

