import type { RecoveryChoices } from "../services/chart-camera-recovery-targets.js";

const pageStyle = `
  #root{position:static!important;display:block!important;min-height:100dvh;height:auto!important;overflow:auto!important;background:#10151d;color:#eef3fb;font:17px/1.5 system-ui,sans-serif;padding:24px 16px;box-sizing:border-box}
  .camera-recovery{max-width:640px;margin:0 auto}.camera-recovery h1{font-size:26px;line-height:1.2}
  .camera-recovery label,.camera-recovery select,.camera-recovery button,.camera-recovery a{display:block;margin:16px 0}
  .camera-recovery select,.camera-recovery button{box-sizing:border-box;min-height:48px;width:100%;font:inherit;border:1px solid #71849e;border-radius:8px;padding:10px;background:#1c293b;color:#fff}
  .camera-recovery select{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.camera-recovery .selected-camera-label{overflow-wrap:anywhere;white-space:normal}.camera-recovery button{cursor:pointer;background:#245b98}.camera-recovery button:disabled{opacity:.6;cursor:wait}
  .camera-recovery a{color:#92c6ff;padding:8px 0}.camera-recovery :focus-visible{outline:3px solid #ffdc72;outline-offset:3px}
  .camera-recovery [role=status],.camera-recovery [role=alert]{overflow-wrap:anywhere;min-height:26px}
  .camera-recovery [hidden]{display:none!important}
  html,body{margin:0!important;overflow:auto!important;height:auto!important;min-height:100%;background:#10151d}
`;
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function applicationUrl(): string {
  const url = new URL(location.href);
  const dedicatedEntry = "recover-chart-view.html";
  if (url.pathname.endsWith(`/${dedicatedEntry}`))
    url.pathname = url.pathname.slice(0, -dedicatedEntry.length);
  url.searchParams.delete("recoverChartView");
  return url.href;
}
async function readBeforeDeadline<T>(read: Promise<T>, expired: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          expired();
          reject(new Error("Local storage did not become available."));
        }, 10_000);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function shell(root: HTMLElement): HTMLElement {
  const style = element("style", pageStyle);
  const main = element("main");
  main.className = "camera-recovery";
  main.append(element("h1", "Восстановление вида графика"));
  root.replaceChildren(style, main);
  return main;
}
export function showStartupFailure(root: HTMLElement): void {
  const main = shell(root);
  main.append(
    element(
      "p",
      "Не удалось запустить приложение. Можно повторить запуск или восстановить сохранённый вид графика."
    )
  );
  const retry = element("button", "Повторить запуск");
  retry.onclick = () => location.reload();
  const recovery = element("a", "Открыть восстановление вида");
  const url = new URL("./recover-chart-view.html", applicationUrl());
  recovery.href = url.href;
  main.append(retry, recovery);
}
export function mountCameraRecovery(root: HTMLElement): void {
  const main = shell(root);
  main.append(
    element(
      "p",
      "Восстанавливается только камера выбранного графика: масштаб, положение и автоматическая шкала цены. Рисунки, история, индикаторы и ключи сохраняются."
    )
  );
  const owner = element("p", "Чтение текущего профиля…");
  const label = element("label", "Выберите график");
  label.htmlFor = "camera-recovery-target";
  const select = element("select");
  select.id = label.htmlFor;
  const selectedLabel = element("p");
  selectedLabel.id = "camera-recovery-selected-label";
  selectedLabel.className = "selected-camera-label";
  selectedLabel.hidden = true;
  select.setAttribute("aria-describedby", selectedLabel.id);
  const restore = element("button", "Восстановить вид");
  const retry = element("button", "Повторить чтение");
  const status = element("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const reopen = element("a", "Открыть приложение");
  reopen.href = applicationUrl();
  const hint = element(
    "p",
    "Если содержимое Chrome остаётся чёрным, полностью закройте и запустите браузер без очистки данных. Сайт не может перезапустить графический процесс браузера."
  );
  main.append(owner, label, select, selectedLabel, restore, status, retry, reopen, hint);
  let choices: RecoveryChoices | undefined;
  let reloadRequired = false;
  const updateSelectedLabel = () => {
    const choice = choices?.targets[Number(select.value)];
    selectedLabel.textContent = choice?.label ?? "";
    selectedLabel.hidden = !choice;
  };
  select.onchange = updateSelectedLabel;
  const load = async () => {
    restore.disabled = true;
    select.disabled = true;
    selectedLabel.hidden = true;
    retry.hidden = true;
    status.textContent = "Чтение сохранённых видов…";
    status.setAttribute("role", "status");
    try {
      choices = await readBeforeDeadline(
        (async () => {
          const { readCameraRecoveryChoices } =
            await import("../services/chart-camera-recovery-targets.js").catch((error: unknown) => {
              reloadRequired = true;
              throw error;
            });
          return readCameraRecoveryChoices();
        })(),
        () => {
          reloadRequired = true;
        }
      );
      owner.textContent =
        choices.owner === "device"
          ? "Профиль: это устройство"
          : "Профиль: текущее локальное рабочее пространство";
      select.replaceChildren(
        ...choices.targets.map(({ label: text }, index) => {
          const option = element("option", text);
          option.value = String(index);
          return option;
        })
      );
      select.value = "0";
      updateSelectedLabel();
      restore.disabled = select.disabled = choices.targets.length === 0;
      status.textContent = choices.targets.length
        ? "Выберите график и восстановите его стандартный вид."
        : "В текущем профиле нет сохранённого графика для восстановления.";
      retry.hidden = choices.targets.length > 0;
    } catch {
      choices = undefined;
      owner.textContent = "Текущий профиль недоступен";
      status.setAttribute("role", "alert");
      status.textContent =
        "Не удалось прочитать локальное хранилище. Графики не запущены. Разрешите хранилище для этого сайта и повторите чтение.";
      retry.hidden = false;
    }
  };
  restore.onclick = async () => {
    const choice = choices?.targets[Number(select.value)];
    if (!choice) return;
    restore.disabled = select.disabled = true;
    status.setAttribute("role", "status");
    status.textContent = "Восстановление вида…";
    try {
      const { recoverChartCamera } = await import("../services/chart-camera-recovery.js");
      await recoverChartCamera(choice.target);
      status.textContent = "Вид восстановлен. Откройте приложение. Остальные данные сохранены.";
      reopen.focus();
    } catch {
      status.setAttribute("role", "alert");
      status.textContent =
        "Не удалось сохранить восстановленный вид. Проверьте доступ к хранилищу и повторите действие.";
    } finally {
      restore.disabled = select.disabled = false;
    }
  };
  retry.onclick = () => {
    if (reloadRequired) location.reload();
    else void load();
  };
  void load();
}
