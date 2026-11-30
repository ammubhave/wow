import {AlertDialog, Button} from "@heroui/react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {IconTooltip} from "@/components/icon-button";
import {m} from "@/paraglide/messages";

import {ControlledAlertDialog} from "./controlled-dialog";

export function ExchangePuzzleHintDialog({
  open,
  setOpen,
  title,
  message,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  title: string;
  message: string;
}) {
  return (
    <ControlledAlertDialog isOpen={open} onOpenChange={setOpen}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <IconTooltip label={m.pub_common_close()}>
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Heading>{title}</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <div className="[&_a]:underline">
              <Markdown remarkPlugins={[remarkGfm]}>{message}</Markdown>
            </div>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              {m.pub_common_close()}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}
