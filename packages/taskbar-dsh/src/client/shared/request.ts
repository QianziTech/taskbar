import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client';
import type { Call } from '../../contracts.js';

export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function createCall(connection: ConnectionHandle): Call {
  const call: Call = async <T>(
    operation: string,
    input: object = {},
    signal?: AbortSignal,
  ): Promise<T> => {
    const result = await connection.rpc.call(
      '/api',
      `taskbar/${operation}`,
      input,
      signal,
    );
    if (!result.ok) throw new Error(result.error.message);
    return result.value as T;
  };

  return call;
}
