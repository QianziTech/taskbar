import { useEffect, useState } from 'react';
import type { Call } from '../../contracts.js';
import { errorText } from './request.js';

export function useQuery<T>(
  call: Call,
  operation: string,
  input: object,
  refresh = 0,
  enabled = true,
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const serialized = JSON.stringify(input);
  useEffect(() => {
    setData(undefined);
    setError('');
    if (!enabled) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    void call<T>(operation, JSON.parse(serialized) as object, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorText(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [call, operation, serialized, refresh, enabled]);
  return { data, error, loading };
}
