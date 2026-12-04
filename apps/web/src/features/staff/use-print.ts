import { useEffect, useState } from 'react';

/**
 * One print job at a time: set what to print, the sheet renders, the browser's print dialog
 * opens, and the job clears once the dialog closes (`afterprint`).
 */
export function usePrintJob<T>(): [T | null, (job: T) => void] {
  const [job, setJob] = useState<T | null>(null);
  useEffect(() => {
    if (job === null) return;
    const done = () => setJob(null);
    window.addEventListener('afterprint', done, { once: true });
    window.print();
    return () => window.removeEventListener('afterprint', done);
  }, [job]);
  return [job, setJob];
}
