import ImageryLayer from "@arcgis/core/layers/ImageryLayer";
import RasterShadedReliefRenderer from "@arcgis/core/renderers/RasterShadedReliefRenderer";
import MultipartColorRamp from "@arcgis/core/rest/support/MultipartColorRamp";
import AlgorithmicColorRamp from "@arcgis/core/rest/support/AlgorithmicColorRamp";
import { SVC } from "./services";

// Энэ модулийг зөвхөн идэвхтэй 2D зурагт DSM асаалттай үед татна.
export function createDsmImage() {
  const colors = ["#2f6b4f", "#9fbf6a", "#f0e2a0", "#c98a4b", "#f4efe9"];
  return new ImageryLayer({
    id: "dsmimg", title: "DSM өндрийн зураг (2D)", url: SVC.dsm,
    format: "lerc", noData: 0, popupEnabled: false,
    renderer: new RasterShadedReliefRenderer({
      hillshadeType: "multi-directional", zFactor: 1.6, scalingType: "none",
      colorRamp: new MultipartColorRamp({
        colorRamps: colors.slice(1).map((toColor, i) => new AlgorithmicColorRamp({ fromColor: colors[i], toColor })),
      }),
    }),
  });
}
