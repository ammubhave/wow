import {Button, Modal, Tooltip} from "@heroui/react";
import {ExternalLinkIcon, ScanSearchIcon, MinusIcon, PlusIcon, RotateCcwIcon} from "lucide-react";
import type {ReactNode} from "react";
import {TransformComponent, TransformWrapper} from "react-zoom-pan-pinch";

import {IconTooltip} from "@/components/icon-button";
import {searchImage} from "@/lib/image-search";
import {m} from "@/paraglide/messages";

function ControlButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip delay={300}>
      <Tooltip.Trigger>
        <Button isIconOnly size="sm" variant="ghost" aria-label={label} onPress={onPress}>
          {children}
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

/**
 * A thumbnail that opens the full image in a modal: scroll or pinch to zoom, drag to pan,
 * double-click to zoom in and out.
 */
export function ImageLightbox({src, alt}: {src: string; alt: string}) {
  return (
    <Modal>
      <Modal.Trigger className="block w-fit max-w-full cursor-zoom-in">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="border-separator max-h-60 max-w-full border object-contain"
        />
      </Modal.Trigger>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="cover">
          <Modal.Dialog aria-label={alt} className="relative h-full overflow-hidden p-0">
            <IconTooltip label={m.ca_common_close()}>
              <Modal.CloseTrigger className="z-10" />
            </IconTooltip>
            <TransformWrapper doubleClick={{mode: "toggle"}} centerOnInit>
              {({zoomIn, zoomOut, resetTransform}) => (
                <>
                  <TransformComponent wrapperClass="size-full!" contentClass="size-full!">
                    <img src={src} alt={alt} className="size-full object-contain" />
                  </TransformComponent>
                  <div className="bg-overlay/80 absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full p-1 shadow-lg backdrop-blur">
                    <ControlButton label={m.ca_lightbox_zoom_out()} onPress={() => void zoomOut()}>
                      <MinusIcon />
                    </ControlButton>
                    <ControlButton
                      label={m.ca_lightbox_reset_zoom()}
                      onPress={() => void resetTransform()}>
                      <RotateCcwIcon />
                    </ControlButton>
                    <ControlButton label={m.ca_lightbox_zoom_in()} onPress={() => void zoomIn()}>
                      <PlusIcon />
                    </ControlButton>
                    <ControlButton
                      label={m.ca_lightbox_search_web()}
                      onPress={() => searchImage(src)}>
                      <ScanSearchIcon />
                    </ControlButton>
                    <ControlButton
                      label={m.ca_lightbox_open_original()}
                      onPress={() => window.open(src, "_blank", "noopener,noreferrer")}>
                      <ExternalLinkIcon />
                    </ControlButton>
                  </div>
                </>
              )}
            </TransformWrapper>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
