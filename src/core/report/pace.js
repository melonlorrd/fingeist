import {addDays, cycleEnd, cycleOf, daysBetween} from '../time.js';
import {amountOf, maxBig, moneyAxis} from './amount.js';
import {spendingLines} from './lines.js';
import {filterRange, makeScope, pastBounds, previousPeriod} from './scope.js';

/** Pace answers "how is this month going", so longer ranges don't get one. */
const MAX_DAYS = 31;

/** Running spending totals, one per day from start to end. */
function runningTotals(txns, start, end) {
    /** @type {Map<string, bigint>} */
    const byDay = new Map();
    for (const line of spendingLines(txns)) {
        byDay.set(line.date, (byDay.get(line.date) ?? 0n) + line.spend);
    }
    const totals = [];
    let total = 0n;
    for (let date = start; date <= end; date = addDays(date, 1)) {
        total += byDay.get(date) ?? 0n;
        totals.push({date, total});
    }
    return totals;
}

/** Where the earlier line ends: a range inside one month is drawn against the whole month before it. */
function earlierEnd(previous, start, end, monthStart) {
    const wholeMonths = previous.from.slice(8) === start.slice(8) && Number(start.slice(8)) === monthStart;
    return wholeMonths && cycleOf(start, monthStart) === cycleOf(end, monthStart)
        ? cycleEnd(cycleOf(previous.from, monthStart), monthStart)
        : previous.to;
}

/**
 * Spending added up day by day, beside the period before it. difference compares the two at the same point.
 * applies is false for ranges too long, or too open, to have a pace.
 */
export function spendingPace(all, project, scope) {
    const none = {applies: false, days: [], total: amountOf(0n, project), difference: null, axis: moneyAxis([], project)};
    const {start, end, ok} = pastBounds(scope, all);
    const previous = previousPeriod(scope, all, project.monthStart);
    if (!ok || !previous || daysBetween(start, end) + 1 > MAX_DAYS) {
        return none;
    }
    const now = runningTotals(filterRange(makeScope({from: start, to: end}), all), start, end);
    const fullEnd = earlierEnd(previous, start, end, project.monthStart);
    const earlierTxns = filterRange(makeScope({from: previous.from, to: fullEnd}), all);
    const before = earlierTxns.length > 0 ? runningTotals(earlierTxns, previous.from, fullEnd) : [];
    const total = now[now.length - 1].total;
    if (now.every((d) => d.total === 0n) && before.every((d) => d.total === 0n)) {
        return {...none, applies: true};
    }

    const point = (d) => (d ? {date: d.date, total: amountOf(d.total, project)} : null);
    const days = Array.from({length: Math.max(now.length, before.length)}, (_, i) => ({
        day: i + 1,
        now: point(now[i]),
        before: point(before[i]),
    }));
    const samePoint = before.find((d) => d.date === previous.to);
    return {
        applies: true,
        days,
        total: amountOf(total, project),
        difference: samePoint ? differenceOf(total, samePoint.total, previous, project) : null,
        axis: moneyAxis([0n, ...now.map((d) => d.total), ...before.map((d) => d.total)], project),
    };
}

function differenceOf(now, before, previous, project) {
    const size = maxBig(now - before, before - now);
    return {
        amount: amountOf(size, project),
        direction: now > before ? 'more' : now < before ? 'less' : 'same',
        from: previous.from,
        to: previous.to,
    };
}
