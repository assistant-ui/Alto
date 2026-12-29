// Keeps what goes wrong while one part of a page is drawn to that part. Without one, React takes the whole page away:
// nothing on it can be used any more, and what somebody hasn't saved can't be reached.
import { Component, type ReactNode } from "react";

/**
 * Round a part that draws what other people wrote (a file, a README, a list of them): where that can't be drawn, a line
 * says so in its place, and the rest of the page goes on. The error goes to the app's error reports, as one that nothing
 * caught does.
 */
export class Boundary extends Component<
  {
    children: ReactNode;
    /** What stands in its place; "This couldn't be shown." if left out. */
    instead?: ReactNode;
    /** The part is drawn again once this is another: what it draws (its text, its rows). */
    of?: unknown;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    reportError(error);
  }

  componentDidUpdate(before: { of?: unknown }) {
    if (this.state.failed && before.of !== this.props.of) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.instead ?? <p className="px-4 py-3 text-meta text-muted-foreground">This couldn't be shown.</p>;
  }
}
