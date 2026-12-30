/** さぶリモの画面の小さな部品。 */
import { useRef, type PointerEvent, type ReactNode } from "react";
import { Button, Note } from "../../../core/web/feature-api";
import type { Outcome } from "../shared/outcome";
import type { Send } from "./api";

const LONG_PRESS_MS = 450;
/** これより指が動いたら、押したのではなく、画面を動かしていると見なす */
const MOVE_LIMIT_PX = 10;

/** 押すと onPress、長押しで onLongPress。長押しのあとに指を離しても、onPress は動かさない */
export function PressButton({
  onPress,
  onLongPress,
  children,
  ...rest
}: {
  onPress(): void;
  onLongPress(): void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  "aria-pressed"?: boolean;
}) {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const long = useRef(false);
  const cancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  const down = (e: PointerEvent) => {
    cancel();
    long.current = false;
    const timer = window.setTimeout(() => {
      long.current = true;
      press.current = null;
      onLongPress();
    }, LONG_PRESS_MS);
    press.current = { timer, x: e.clientX, y: e.clientY };
  };
  const move = (e: PointerEvent) => {
    const from = press.current;
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVE_LIMIT_PX) cancel();
  };
  return (
    <button
      type="button"
      {...rest}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (!long.current) onPress();
        long.current = false;
      }}
    >
      {children}
    </button>
  );
}

/** 送った結果と、送り直しのボタン */
export function OutcomeView({ busy, outcome, send }: { busy: boolean; outcome: Outcome | null; send: Send }) {
  return (
    <div aria-live="polite" className="kaden-outcome">
      {busy && <Note>送っています…</Note>}
      {outcome?.lines.map((line, i) => (
        <Note key={i} tone={line.error ? "error" : undefined}>
          {line.text}
        </Note>
      ))}
      {outcome?.again.map((a) => (
        <Button key={a.label} variant="secondary" disabled={busy} onClick={() => void send(a.items, a.repeat)}>
          {a.label}
        </Button>
      ))}
    </div>
  );
}
