// A lecture includes many model calls. A transport heartbeat proves the stream
// is alive, not that the generation will finish, so keep an overall deadline.
export const PREP_LIMIT_MS = 30 * 60 * 1000;
export const PREP_HEARTBEAT_MS = 12_000;
export const PREP_IDLE_MS = 2 * 60 * 1000;
export const PREP_TIMEOUT_MESSAGE =
  'AI 备课已达到 30 分钟上限。原讲义保留，请重试或换用更快的模型。';

export async function withLectureDeadline<T>(
  parent: AbortSignal,
  streaming: boolean,
  run: (signal: AbortSignal, activity: () => void) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  let idle: ReturnType<typeof setTimeout> | undefined;
  const abort = (message: string) => controller.abort(new DOMException(message, 'TimeoutError'));
  // Give the route time to return its final packet if the server's limit wins.
  const total = setTimeout(
    () => abort(streaming ? PREP_TIMEOUT_MESSAGE : 'AI 生成已超过 30 分钟，请稍后重试。'),
    PREP_LIMIT_MS + 30_000,
  );
  const activity = () => {
    if (!streaming || signal.aborted) return;
    clearTimeout(idle);
    idle = setTimeout(
      () => abort('备课连接连续 2 分钟未收到进度或心跳。原讲义保留，请检查连接后重试。'),
      PREP_IDLE_MS,
    );
  };
  try {
    signal.throwIfAborted();
    activity();
    const result = await run(signal, activity);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    // Fetch and body readers can wrap a timeout in a generic AbortError.
    if (signal.aborted) throw signal.reason;
    throw error;
  } finally {
    clearTimeout(total);
    clearTimeout(idle);
  }
}
