import {Button, Modal} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";

import {ControlledModal} from "@/components/controlled-dialog";
import {IconTooltip} from "@/components/icon-button";
import {HelpLink} from "@/docs/components/help-link";
import {isolate} from "@/lib/direction";
import {PUZZLE_FORMULA_GROUPS} from "@/lib/formula-docs";
import {m} from "@/paraglide/messages";

/** The puzzle formulas, shared with the docs' formula reference (see lib/formula-docs.ts). Read at
 * render, so the titles and descriptions follow the language. */
const groups = () =>
  PUZZLE_FORMULA_GROUPS.map(group => ({title: group.title, tools: group.formulas}));

/** How the actions' names are set off in the help sentences (module-level: a stable component). */
const Emphasis = ({children}: {children?: React.ReactNode}) => (
  <span className="text-foreground font-medium">{children}</span>
);

/** The built-in sheet's puzzle formulas and actions, with examples to drop into a cell. */
export function SheetToolsDialog({
  isOpen,
  onOpenChange,
  onInsert,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Puts the formula in the selected cell; false when nothing is selected. */
  onInsert: (formula: string) => boolean;
}) {
  return (
    <ControlledModal isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog>
          <IconTooltip label={m.cn_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.cn_sheet_tools_heading()}</Modal.Heading>
            <p className="text-muted text-sm">{m.cn_sheet_tools_description()}</p>
            <HelpLink slug="reference/formulas">{m.cn_sheet_tools_all_formulas()}</HelpLink>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-5">
            {groups().map(group => (
              <section key={group.title} className="flex flex-col gap-2">
                <h3 className="text-muted text-xs font-medium tracking-wide uppercase">
                  {group.title}
                </h3>
                <ul className="divide-separator flex flex-col divide-y">
                  {group.tools.map(tool => (
                    <li key={tool.name} className="flex items-start gap-3 py-2.5">
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="font-mono text-sm font-semibold">{tool.name}</span>
                        <span className="text-muted text-sm">{tool.what}</span>
                        <span className="text-xs">
                          <code dir="ltr" className="bg-default rounded px-1 py-0.5">
                            {tool.example}
                          </code>
                          <span className="text-muted">
                            {m.cn_sheet_tools_gives({gives: isolate(tool.gives)})}
                          </span>
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={m.cn_sheet_tools_insert_aria({name: tool.name})}
                        onPress={() => {
                          if (onInsert(tool.example)) onOpenChange(false);
                        }}>
                        {m.cn_sheet_tools_insert()}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <section className="flex flex-col gap-2">
              <h3 className="text-muted text-xs font-medium tracking-wide uppercase">
                {m.cn_sheet_tools_right_click()}
              </h3>
              <ul className="text-muted flex list-disc flex-col gap-1.5 ps-5 text-sm">
                <li>
                  <ParaglideMessage
                    message={m.cn_sheet_tools_crossword_help}
                    markup={{b: Emphasis}}
                  />
                </li>
                <li>
                  <ParaglideMessage
                    message={m.cn_sheet_tools_highlight_help}
                    markup={{b: Emphasis}}
                  />
                </li>
              </ul>
            </section>
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
