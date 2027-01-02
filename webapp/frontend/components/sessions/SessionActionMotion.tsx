import { Component, type RefObject } from "react";
import styles from "./SessionDetailPopover.module.css";

type Props = {
  surface: RefObject<HTMLElement | null>;
  status: string;
};

const timing = { duration: 200, easing: "cubic-bezier(.2, 0, 0, 1)" };

function measure(panel: HTMLElement) {
  const commands = panel.querySelector<HTMLElement>("." + styles.commands);
  if (!commands) return null;
  const bounds = commands.getBoundingClientRect();
  const buttons = new Map<string, { node: HTMLElement; x: number; y: number }>();
  for (const node of commands.querySelectorAll<HTMLElement>("button[data-command]")) {
    const rect = node.getBoundingClientRect();
    buttons.set(node.dataset.command!, {
      node,
      x: rect.left - bounds.left,
      y: rect.top - bounds.top,
    });
  }
  const keys = panel.querySelector<HTMLElement>("." + styles.keys);
  const status = panel.querySelector<HTMLElement>("." + styles.entireStatus);
  return {
    height: bounds.height,
    commands,
    buttons,
    status,
    keys,
    keysHeight: keys?.offsetHeight,
    statusHeight: status?.parentElement?.offsetHeight,
  };
}

type Snapshot = ReturnType<typeof measure>;

// Read the old layout just before React changes the action list. Measuring at
// click time would miss keyboard updates, undo and changes received via SWR.
export class SessionActionMotion extends Component<Props, object, Snapshot> {
  private running: Animation[] = [];

  private stop() {
    this.running.forEach((animation) => animation.cancel());
    this.running = [];
  }

  componentWillUnmount() {
    this.stop();
  }

  getSnapshotBeforeUpdate(previous: Props) {
    const panel = this.props.surface.current;
    if (
      previous.status === this.props.status ||
      !panel?.animate ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return null;
    return measure(panel);
  }

  componentDidUpdate(_previous: Props, _state: object, before?: Snapshot) {
    const panel = this.props.surface.current;
    if (!before || !panel) return;
    this.stop();
    const after = measure(panel);
    if (!after) return;
    const { status } = after;
    if (status) {
      this.running.push(
        status.animate(
          [
            { opacity: 0.25, translate: "0 3px" },
            { opacity: 1, translate: "0 0" },
          ],
          timing,
        ),
      );
    }
    const resize = (node: HTMLElement | null | undefined, from?: number, to?: number) => {
      if (node && from && to && from !== to) {
        this.running.push(node.animate([{ height: from + "px" }, { height: to + "px" }], timing));
      }
    };
    resize(after.commands, before.height, after.height);
    resize(after.keys, before.keysHeight, after.keysHeight);
    resize(status?.parentElement, before.statusHeight, after.statusHeight);
    for (const [id, button] of after.buttons) {
      const old = before.buttons.get(id);
      if (old && old.x === button.x && old.y === button.y) continue;
      const from = old
        ? { translate: old.x - button.x + "px " + (old.y - button.y) + "px" }
        : { opacity: 0, translate: "0 4px" };
      this.running.push(button.node.animate([from, { translate: "0 0" }], timing));
    }
  }

  render() {
    return null;
  }
}
