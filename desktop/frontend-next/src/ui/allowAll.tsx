import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { savedNotApplied } from "../i18n/kernel";
import { pinToViewport, useFollow } from "./place";
import type { AgentPort, ApprovalMode } from "../port/port";
import type { PermissionRow } from "./approvals";

// 「全部放行（打破沙箱）」是两件事合起来：不再逐次询问，并且命令不再关在沙箱里。
// 审批那半由内核的 yolo 模式负责，沙箱那半是配置里的 bash 档位。少任何一半，它承诺的
// 「什么都读得到、什么都不拦」就不成立，所以两者在这里一起动。
export const ALLOW_ALL: ApprovalMode = "yolo";

// 沙箱档位被覆盖前的原值。离开这一档时原样放回去：是我们把它关掉的，就该由
// 我们把它打开，而不是替用户另做一次决定。
const ORIGIN_KEY = "rx-sandbox-before-allow-all";

// 「档位已经写进配置，但这个对话还在按旧边界跑」的记号。沙箱档位是在运行时
// 组装时读进去的，运行中的对话不会重读它；于是保存会被写下却没被应用——
// 这个记号就是那份「写下却没应用」的凭据，让界面随时说得清自己处在哪一步。
const PENDING_KEY = "rx-sandbox-pending-rebuild";

const remember = (bash: string) => {
  try {
    localStorage.setItem(ORIGIN_KEY, bash);
  } catch {
    // 没有存储的窗口照样拿到这个模式，只是离开时无法还原。
  }
};

const peek = (): string => {
  try {
    return localStorage.getItem(ORIGIN_KEY) ?? "";
  } catch {
    return "";
  }
};

const forget = () => {
  try {
    localStorage.removeItem(ORIGIN_KEY);
  } catch {
    // 没有存储就没有原值可清。
  }
};

/** markPending 记下「已写入、尚未应用」。 */
export function markPending(): void {
  try {
    localStorage.setItem(PENDING_KEY, "1");
  } catch {
    // 没有存储就只是这一段对话里看不到这个记号。
  }
}

/** clearPending 抹掉「已写入、尚未应用」：设置真的被应用了。 */
export function clearPending(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // 没有存储就没有记号可清。
  }
}

/** pendingRebuild 读的是「档位写进配置了，但这个对话还在按旧边界跑」。 */
export function pendingRebuild(): boolean {
  try {
    return localStorage.getItem(PENDING_KEY) === "1";
  } catch {
    return false;
  }
}

/** applyAllowAll 把两半一起打开。
 *
 * 顺序是有讲究的：先免掉询问，再撤掉沙箱。这样失败时留下的永远是安全的那一半
 * ——询问已免但命令仍关着——而不是命令已放开却还要逐次询问。反过来先撤沙箱，
 * 一个被拒绝的询问就会落在一台已经敞开的机器上。 */
export async function applyAllowAll(port: AgentPort): Promise<void> {
  await port.setApprovalMode(ALLOW_ALL);
  const box = await port.sandbox();
  if (box.bash === "off") return;
  remember(box.bash);
  try {
    await port.saveSandbox({ ...box, bash: "off" });
    clearPending();
  } catch (e) {
    // 沙箱档位是在运行时组装时读进去的：这个对话还在跑的时候保存，配置写下了，
    // 运行时却还是旧边界。记下这一点，界面才不会把「没生效」说成「生效了」。
    if (savedNotApplied(e)) markPending();
    throw e;
  }
}

/** leaveAllowAll 把两半一起关掉。
 *
 * 两半各自尽力：一边失败不拦着另一边。沙箱关不回去时仍要恢复询问——命令
 * 不受限时每个动作都有人过问，比没人问安全。反过来询问被拒绝时（正在跑
 * 任务时内核会拒绝），留下的是「命令受限但不再询问」，也是安全的那一半。 */
export async function leaveAllowAll(port: AgentPort, next: ApprovalMode): Promise<void> {
  const origin = peek();
  let failure: unknown = null;
  if (origin) {
    const box = await port.sandbox().catch(() => null);
    if (box && box.bash === "off") {
      try {
        await port.saveSandbox({ ...box, bash: origin });
        clearPending();
        forget();
      } catch (e) {
        if (savedNotApplied(e)) markPending();
        failure = e;
      }
    } else if (box) {
      // 沙箱已经不在「关着」那一档：原值说的不是它现在的样子，留着只会让
      // 下一次离开把一个陌生的档位写回去。
      forget();
    }
    // 读不到现在的档位，就不知道沙箱是不是我们关的那一个：原值留着，
    // 下一次离开还能再试。
  }
  try {
    await port.setApprovalMode(next);
  } catch (e) {
    failure = failure ?? e;
  }
  if (failure) throw failure;
}

/** applyChoice 是菜单里那一档的落点。
 *
 * 「全部放行（打破沙箱）」连沙箱一起撤掉；其余三档只动审批模式。 */
export function applyChoice(port: AgentPort, row: PermissionRow): Promise<void> {
  return row.breaksSandbox ? applyAllowAll(port) : leaveAllowAll(port, row.mode);
}

/** applyNow 让已经写进配置的沙箱档位在这个对话里立刻生效。
 *
 * 档位是在运行时组装时读进去的，所以「停止任务」本身不改变任何边界：运行时
 * 还是组装时那一个。要让它换掉，得在停下来之后**再保存一次**同样的设置——
 * 保存这一步会触发运行时重建，重建才会重新读配置。
 *
 * 停任务与重建之间有一小段空当（内核判忙时连收尾都算忙），所以这里等它
 * 真的空下来再保存；等不到就把话留给界面，如实说「仍在运行中」。 */
export async function applyNow(port: AgentPort): Promise<void> {
  await Promise.resolve().then(() => port.cancel()).catch(() => {});
  await waitIdle(port);
  const box = await port.sandbox();
  await port.saveSandbox(box);
  clearPending();
}

/** waitIdle 等这个对话真的空下来。收尾中的那一段也算忙，所以只认 status 说
 *  不在跑了。 */
async function waitIdle(port: AgentPort, tries = 40): Promise<void> {
  for (let i = 0; i < tries; i++) {
    const status = await Promise.resolve().then(() => port.status()).catch(() => null);
    if (!status || !status.running) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** AllowAllConfirm 是选这一档时被问的那句话。它说出这一档对文件和对命令做了
 *  什么，因为那两样事在选完之后就看不出来了。
 *
 *  它浮在菜单旁边，不占菜单里的一行：横插在选项中间会把列表撑变形，读起来
 *  像菜单坏了一块。它锚在触发它的那一行旁边，右边放不下就落到下方。 */
export function AllowAllConfirm({
  anchor,
  layer,
  onGo,
  onCancel,
}: {
  /** 触发它的那一行，浮层贴着它。 */
  anchor: HTMLElement | null;
  /** 浮层自己的位置：菜单要知道它在哪，才不会把点它当成「点了外面」。 */
  layer?: RefObject<HTMLElement | null>;
  onGo: () => void;
  onCancel: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;

  const place = useCallback(() => {
    const el = box.current;
    const at = anchorRef.current;
    if (!el || !at) return;
    const r = at.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const gap = 8;
    const edge = 6;
    // 右边放得下就放右边（贴着那一行，不盖住它），放不下就落到下方。
    const beside = r.right + gap + b.width <= innerWidth - edge;
    pinToViewport(el, beside ? r.right + gap : r.left, beside ? r.top : r.bottom + gap);
  }, []);

  useLayoutEffect(() => {
    place();
    // 浮层第一次量到的宽度未必是最终的：字换行了，宽度就变了。
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [place]);
  useFollow(true, place, undefined, useMemo(() => ({ anchor: anchorRef, container: box }), []));

  // 焦点进到浮层里，但不落在那个会拆掉沙箱的按钮上：误按一下就是不可逆的。
  useEffect(() => {
    box.current?.focus();
  }, []);

  // 菜单要知道浮层在哪，才不会把点它当成「点了外面」把整张菜单收走。
  useEffect(() => {
    layer!.current = box.current;
    return () => {
      layer!.current = null;
    };
  }, [layer]);

  return createPortal(
    <div
      className="allowall-pop"
      role="alertdialog"
      aria-label={t("safety.allow_all_confirm_what")}
      tabIndex={-1}
      ref={box}
    >
      <div className="allowall-pop-t">
        <span className="q">{t("safety.allow_all_confirm_what")}</span>
        <span className="h">{t("safety.allow_all_confirm_hint")}</span>
      </div>
      <div className="allowall-pop-a">
        <button type="button" data-action="layer.dismiss" onClick={onCancel}>
          {t("common.cancel")}
        </button>
        <button type="button" data-action="safety.allow-all-confirm" data-danger="" onClick={onGo}>
          {t("safety.allow_all_confirm_go")}
        </button>
      </div>
    </div>,
    document.body,
  );
}
