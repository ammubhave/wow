import {Button, Drawer, Tabs} from "@heroui/react";
import {BookOpenIcon, ClipboardCopyIcon} from "lucide-react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";

import {CopiedIcon, useCopied} from "@/components/copy-feedback";
import {IconButton, IconTooltip} from "@/components/icon-button";
import {track} from "@/lib/analytics";
import {endSide} from "@/lib/direction";
import {REFERENCE_TABLES, type ReferenceTable, SEMAPHORE, tableAsTsv} from "@/lib/reference-tables";
import {m} from "@/paraglide/messages";

/** A table's title, by its id (the title in the data is the fallback). */
function tableTitle(table: ReferenceTable): string {
  const titles: Record<string, () => string> = {
    alphabet: m.cn_reference_title_alphabet,
    numbers: m.cn_reference_title_numbers,
    elements: m.cn_reference_title_elements,
    states: m.cn_reference_title_states,
    roman: m.cn_reference_title_roman,
    frequency: m.cn_reference_title_frequency,
  };
  return titles[table.id]?.() ?? table.title;
}

/** A column's header, by its name in the data (which is the fallback). */
function columnLabel(column: string): string {
  const labels: Record<string, () => string> = {
    Letter: m.cn_reference_column_letter,
    Number: m.cn_reference_column_number,
    Binary: m.cn_reference_column_binary,
    NATO: m.cn_reference_column_nato,
    Morse: m.cn_reference_column_morse,
    Braille: m.cn_reference_column_braille,
    Semaphore: m.cn_reference_column_semaphore,
    Phone: m.cn_reference_column_phone,
    Digit: m.cn_reference_column_digit,
    Symbol: m.cn_reference_column_symbol,
    Name: m.cn_reference_column_name,
    Code: m.cn_reference_column_code,
    State: m.cn_reference_column_state,
    Numeral: m.cn_reference_column_numeral,
    Value: m.cn_reference_column_value,
    Percent: m.cn_reference_column_percent,
  };
  return labels[column]?.() ?? column;
}

/** A letter's semaphore: the two arms as the reader sees them. */
function SemaphoreFigure({letter}: {letter: string}) {
  const arms = SEMAPHORE[letter];
  if (!arms) return null;
  return (
    <svg
      viewBox="-12 -12 24 24"
      className="size-6"
      aria-label={m.cn_reference_semaphore_aria({letter})}
      role="img">
      <circle r="2" fill="currentColor" opacity="0.5" />
      {arms.map(position => {
        // 0 is down, going clockwise (as the reader sees it).
        const angle = (position * Math.PI) / 4;
        return (
          <line
            key={position}
            x1="0"
            y1="0"
            x2={(-Math.sin(angle) * 10).toFixed(2)}
            y2={(Math.cos(angle) * 10).toFixed(2)}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

function TablePanel({table}: {table: ReferenceTable}) {
  const [copied, markCopied] = useCopied();
  const semaphoreColumn = table.columns.indexOf("Semaphore");
  const brailleColumn = table.columns.indexOf("Braille");
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="secondary"
          onPress={() =>
            void navigator.clipboard.writeText(tableAsTsv(table)).then(
              () => {
                markCopied();
                track("reference_table_copied", {table: table.id});
                return undefined;
              },
              () => toast.error(m.cn_reference_copy_error())
            )
          }>
          <CopiedIcon copied={copied} icon={<ClipboardCopyIcon />} />
          {copied ? m.cn_reference_copied() : m.cn_reference_copy_table()}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface sticky top-0">
            <tr className="text-muted text-left text-xs">
              {table.columns.map(column => (
                <th key={column} className="py-1.5 pe-3 font-medium whitespace-nowrap">
                  {columnLabel(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map(row => (
              <tr key={row.join("\t")} className="border-separator border-t">
                {row.map((cell, i) => (
                  <td
                    // oxlint-disable-next-line react/no-array-index-key -- a fixed table's columns.
                    key={i}
                    className={cn(
                      "py-1 pe-3 whitespace-nowrap",
                      i === 0 ? "font-semibold" : "font-mono",
                      // Braille dots are tiny at text size.
                      i === brailleColumn && "font-sans text-2xl leading-none"
                    )}>
                    {i === semaphoreColumn ? <SemaphoreFigure letter={row[0]!} /> : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * The puzzle page's reference tables (NATO, Morse, braille, semaphore, elements, states, …), in a
 * drawer beside the sheet, so solvers don't need other tabs open for them. Each copies into the
 * sheet as cells.
 */
export function ReferenceDrawer() {
  return (
    <Drawer>
      <IconButton size="sm" variant="ghost" label={m.cn_reference_tables()}>
        <BookOpenIcon />
      </IconButton>
      <Drawer.Backdrop>
        <Drawer.Content placement={endSide()}>
          <Drawer.Dialog className="flex h-full w-[min(32rem,95vw)] flex-col">
            <IconTooltip label={m.cn_common_close()}>
              <Drawer.CloseTrigger />
            </IconTooltip>
            <Drawer.Header>
              <Drawer.Heading>{m.cn_reference_heading()}</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body className="flex min-h-0 flex-1 flex-col">
              <Tabs className="flex min-h-0 flex-1 flex-col">
                <Tabs.ListContainer className="overflow-x-auto">
                  <Tabs.List aria-label={m.cn_reference_tables()} className="w-fit">
                    {REFERENCE_TABLES.map(table => (
                      <Tabs.Tab
                        key={table.id}
                        id={table.id}
                        className="h-7 px-3 text-xs whitespace-nowrap">
                        {tableTitle(table)}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    ))}
                  </Tabs.List>
                </Tabs.ListContainer>
                {REFERENCE_TABLES.map(table => (
                  <Tabs.Panel
                    key={table.id}
                    id={table.id}
                    className="flex min-h-0 flex-1 flex-col pt-3">
                    <TablePanel table={table} />
                  </Tabs.Panel>
                ))}
              </Tabs>
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}
