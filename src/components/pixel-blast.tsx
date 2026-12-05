import {lazy, Suspense} from "react";

import {Optional} from "./optional";
import type {PixelBlastProps} from "./pixel-blast-canvas";

// three + postprocessing are ~0.5 MB of JS for a purely decorative background, so load them in their
// own chunk instead of blocking the page that renders it.
const PixelBlastCanvas = lazy(() => import("./pixel-blast-canvas"));

export default function PixelBlast(props: PixelBlastProps) {
  return (
    // Decoration: left out of session replays, which record canvases (see __root.tsx).
    <div data-replay-skip className="contents">
      <Optional area="pixel-blast">
        <Suspense fallback={null}>
          <PixelBlastCanvas {...props} />
        </Suspense>
      </Optional>
    </div>
  );
}
