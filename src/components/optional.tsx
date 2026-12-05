import {Button} from "@heroui/react";
import {posthog} from "posthog-js";
import {Component, Fragment, type ReactNode} from "react";

import {m} from "@/paraglide/messages";

/**
 * Keeps a failure in a part of the page that isn't essential to that part, instead of the whole page
 * giving way to the error screen. Without it, a decoration that needs something this browser lacks
 * (WebGL turned off, a canvas blocked by a privacy extension), or whose code failed to download,
 * would take down everything around it.
 *
 * `fallback` is shown in its place: nothing by default (decorations, background helpers). With
 * `retry` (a panel people use), it says so and offers to load it again instead.
 */
export class Optional extends Component<
  {
    /** Names the part in the error report. */
    area: string;
    fallback?: ReactNode;
    retry?: boolean;
    children: ReactNode;
  },
  {failed: boolean; attempt: number}
> {
  override state = {failed: false, attempt: 0};

  static getDerivedStateFromError() {
    return {failed: true};
  }

  override componentDidCatch(error: unknown) {
    if (import.meta.env.PROD) posthog.captureException(error, {area: this.props.area});
    else console.error(error);
  }

  override render() {
    const {fallback = null, retry = false, children} = this.props;
    if (!this.state.failed) {
      // Keyed by attempt, so trying again starts afresh (no wrapper element: layouts around
      // it, like a parent's child selectors, see the children themselves).
      return <Fragment key={this.state.attempt}>{children}</Fragment>;
    }
    if (!retry) return fallback;
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-muted text-sm">{m.core_optional_error()}</p>
        <Button
          size="sm"
          variant="secondary"
          onPress={() => this.setState(s => ({failed: false, attempt: s.attempt + 1}))}>
          {m.core_optional_retry()}
        </Button>
      </div>
    );
  }
}
