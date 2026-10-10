# tinytapeout_gds_viewer

you can use https://github.com/mbalestrini/GDS2glTF to generate the glTF file from a GDS file (right now tested and built for SKY130 pdk and small designs)

## Local development

You need nodejs 16 or higher installed. Get it from https://nodejs.org/en/download/.

Run `npm install` to install dependencies.

Finally, run `npm start` to start the development server. Go to http://localhost:5173 to see the app.

## ASAP7 layouts

Open http://localhost:5173/?pdk=asap7, then drop a GDS file into the viewer or use
the file picker. The legacy query parameter `?process=ASAP7` also selects this preset.
For a hosted file, use `?pdk=asap7&url=<URL-encoded-GDS-URL>`; the file server must
allow cross-origin requests when it is on a different origin.

The preset supports ASAP7 **1x layouts with micrometer user units**, such as
OpenROAD-flow-scripts' final GDS exports. It does not rescale 4x layouts.
Standard-cell row height is an in-plane dimension; the preset specifies the
vertical layer stack instead.

Layer numbers follow the
[OpenROAD ASAP7 layer map](https://github.com/The-OpenROAD-Project/OpenROAD-flow-scripts/blob/master/flow/platforms/asap7/KLayout/asap7.lyp).
M1–M9 thicknesses and V1–V8 gaps follow the
[ASAP7 1x interconnect technology file](https://github.com/snishizawa/asap7_snps/blob/main/starrc/asap07.itf.x1),
with the bottom of M1 defined as z = 0.

Below M1, the substrate, well, active, fin, gate, local interconnect and V0 heights
are schematic. The viewer extrudes the drawing masks without applying gate-cut
or other process operations, so this is not a physical FinFET reconstruction.
Implant, threshold-voltage, boundary, label and pin masks are omitted.
The upper stack stops at M9; V9 and the pad layer are not included.

## Deployment

Run `npm run build` to build the app for production. The build artifacts will be stored in the `dist/` directory.
