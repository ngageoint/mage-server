import { Export } from './entities.export';
import moment from 'moment';

export function getSummaryBounds(item: Export): SummaryBounds {
    const observationStart = moment(item.summary?.observations?.startTimestamp ?? null)
    const observationEnd = moment(item.summary?.observations?.endTimestamp ?? null)
    const locationStart = moment(item.summary?.locations?.startTimestamp ?? null)
    const locationEnd = moment(item.summary?.locations?.endTimestamp ?? null)

    return {
        start: compare(
            observationStart.isValid() ? observationStart.valueOf() : null,
            locationStart.isValid() ? locationStart.valueOf() : null,
            Math.min
        ),
        end: compare(
            observationEnd.isValid() ? observationEnd.valueOf() : null,
            locationEnd.isValid() ? locationEnd.valueOf() : null,
            Math.max
        )
    }
}

export interface SummaryBounds {
    start: number | null;
    end: number | null;
}

function compare(timestamp1: number | null, timestamp2: number | null, operator: (t1: number, t2: number) => number): number | null {
    if (timestamp1 == null && timestamp2 == null) return null
    if (timestamp1 == null) return timestamp2
    if (timestamp2 == null) return timestamp1

    return operator(timestamp1, timestamp2)
  }