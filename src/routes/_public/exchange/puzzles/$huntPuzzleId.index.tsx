import {
  Alert,
  Breadcrumbs,
  Button,
  buttonVariants,
  Dropdown,
  InputGroup,
  Label,
  Spinner,
} from "@heroui/react";
import {useMutation, useSuspenseQuery} from "@tanstack/react-query";
import {createFileRoute, Link} from "@tanstack/react-router";
import {ChevronDownIcon, PencilIcon} from "lucide-react";
import {Suspense, useState} from "react";
import {toast} from "sonner";

import {ExchangePuzzleHintDialog} from "@/components/exchange-puzzle-hint-dialog";
import {ExchangePuzzleSkeleton} from "@/components/exchange-skeletons";
import {ExchangeTopBar} from "@/components/exchange-top-bar";
import {useAppForm} from "@/components/form";
import {PuzzleRichTextEditor} from "@/components/rich-text-editor";
import {celebrate} from "@/lib/confetti";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_public/exchange/puzzles/$huntPuzzleId/")({
  // Prefetch so the page renders with data instead of suspending (and flashing) on mount.
  loader: ({context: {queryClient}, params: {huntPuzzleId}}) =>
    Promise.all([
      queryClient.ensureQueryData(orpc.exchange.puzzles.get.queryOptions({input: {huntPuzzleId}})),
      queryClient.ensureQueryData(orpc.exchange.isAdmin.queryOptions()),
    ]),
  pendingComponent: ExchangePuzzleSkeleton,
  component: KeyedRouteComponent,
});

// Remount per puzzle so the form and the (uncontrolled) rich text editors don't keep showing the
// previous puzzle when navigating directly between puzzles (e.g. via browser history).
function KeyedRouteComponent() {
  const {huntPuzzleId} = Route.useParams();
  return (
    <Suspense key={huntPuzzleId} fallback={<ExchangePuzzleSkeleton />}>
      <RouteComponent />
    </Suspense>
  );
}

function RouteComponent() {
  const {huntPuzzleId} = Route.useParams();
  const puzzle = useSuspenseQuery(
    orpc.exchange.puzzles.get.queryOptions({input: {huntPuzzleId: huntPuzzleId}})
  ).data;
  const submitAnswer = useMutation(
    orpc.exchange.puzzles.submitAnswer.mutationOptions({
      onSuccess: async data => {
        if (data.isCorrect) {
          await celebrate();
        }
      },
      onError: () => {
        toast.error(m.pub_exchange_check_answer_failed());
      },
    })
  );

  const form = useAppForm({
    defaultValues: {answer: ""},
    onSubmit: async ({value}) => {
      // Errors are reported by `onError`.
      await submitAnswer
        .mutateAsync({huntPuzzleId: huntPuzzleId, answer: value.answer})
        .catch(() => {});
    },
  });

  const isAdmin = useSuspenseQuery(orpc.exchange.isAdmin.queryOptions()).data;

  const [activeHintIndex, setActiveHintIndex] = useState<number | null>(null);
  const [isExchangePuzzleHintDialogOpen, setIsExchangePuzzleHintDialogOpen] = useState(false);
  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* The breadcrumb bar must be a direct child of this column: a sticky element only sticks
          within its parent. (The dialog renders nothing in place while closed.) */}
      <ExchangePuzzleHintDialog
        open={isExchangePuzzleHintDialogOpen}
        setOpen={setIsExchangePuzzleHintDialogOpen}
        title={activeHintIndex !== null ? puzzle.hunt_puzzles.hints![activeHintIndex]!.title : ""}
        message={
          activeHintIndex !== null ? puzzle.hunt_puzzles.hints![activeHintIndex]!.message : ""
        }
      />
      <ExchangeTopBar>
        <Breadcrumbs>
          <Breadcrumbs.Item href="/exchange">{m.pub_nav_puzzle_exchange()}</Breadcrumbs.Item>
          <Breadcrumbs.Item href={`/exchange/hunts/${puzzle.hunts.id}`}>
            {puzzle.hunts.name}
          </Breadcrumbs.Item>
          <Breadcrumbs.Item>{puzzle.hunt_puzzles.title}</Breadcrumbs.Item>
        </Breadcrumbs>
      </ExchangeTopBar>
      <div className="flex flex-col items-center gap-4">
        {/* Phones: the title, then its buttons under it (side by side they squeezed the title). */}
        <div className="flex w-full flex-col items-center gap-3 sm:grid sm:grid-cols-[1fr_auto_1fr]">
          <div className="hidden sm:block" />
          <div className="text-center text-2xl font-bold">{puzzle.hunt_puzzles.title}</div>
          <div className="flex flex-wrap items-center justify-center gap-1 sm:justify-self-end">
            {puzzle.hunt_puzzles.hints && puzzle.hunt_puzzles.hints.length > 0 && (
              <Dropdown>
                <Button variant="outline">
                  {m.pub_puzz_hints()}
                  <ChevronDownIcon />
                </Button>
                <Dropdown.Popover className="w-(--trigger-width) min-w-56" placement="bottom end">
                  <Dropdown.Menu
                    onAction={key => {
                      setActiveHintIndex(Number(key));
                      setIsExchangePuzzleHintDialogOpen(true);
                    }}>
                    {puzzle.hunt_puzzles.hints.map((hint, index) => (
                      // oxlint-disable-next-line react/no-array-index-key -- hints have no id; the index is the hint's identity (it is also the item id / activeHintIndex) and the list is static
                      <Dropdown.Item key={index} id={index} textValue={hint.title}>
                        <Label>{hint.title}</Label>
                      </Dropdown.Item>
                    ))}
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown>
            )}
            <Link
              to="/exchange/puzzles/$huntPuzzleId/solution"
              params={{huntPuzzleId: puzzle.hunt_puzzles.id}}
              className={buttonVariants({variant: "outline"})}>
              {m.pub_puzz_solution()}
            </Link>
            {isAdmin && (
              <Link
                to="/exchange/puzzles/$huntPuzzleId/edit"
                params={{huntPuzzleId: puzzle.hunt_puzzles.id}}
                className={buttonVariants({variant: "outline"})}>
                <PencilIcon />
                {m.pub_exchange_edit()}
              </Link>
            )}
          </div>
        </div>

        <form.AppForm>
          <form.Form className="w-full max-w-lg">
            <InputGroup>
              <form.AppField name="answer">
                {field => (
                  <InputGroup.Input
                    aria-label={m.pub_puzz_answer_label()}
                    className="uppercase"
                    value={field.state.value}
                    onChange={value => field.handleChange(value.target.value)}
                    onBlur={field.handleBlur}
                  />
                )}
              </form.AppField>
              <InputGroup.Suffix className="pe-0">
                <Button type="submit" isPending={submitAnswer.isPending}>
                  {m.pub_puzz_submit_answer()}
                </Button>
              </InputGroup.Suffix>
            </InputGroup>
          </form.Form>
        </form.AppForm>

        {submitAnswer.isPending ? (
          <Alert className="w-full max-w-lg">
            <Alert.Indicator>
              <Spinner size="sm" />
            </Alert.Indicator>
            <Alert.Content>
              <Alert.Title>{m.pub_exchange_checking_answer()}</Alert.Title>
            </Alert.Content>
          </Alert>
        ) : (
          submitAnswer.data && (
            <Alert
              className="w-full max-w-lg"
              status={
                submitAnswer.data.isCorrect
                  ? "success"
                  : submitAnswer.data.isPartial
                    ? "warning"
                    : "danger"
              }>
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>
                  {submitAnswer.data.isCorrect
                    ? m.pub_exchange_correct()
                    : submitAnswer.data.isPartial
                      ? submitAnswer.data.message
                      : m.pub_exchange_incorrect()}
                </Alert.Title>
              </Alert.Content>
            </Alert>
          )
        )}
      </div>
      <div className="dark:bg-surface bg-surface-secondary flex flex-col gap-4">
        <PuzzleRichTextEditor
          huntPuzzleId={huntPuzzleId}
          defaultValue={puzzle.hunt_puzzles.contents ?? undefined}
        />
      </div>
    </div>
  );
}
