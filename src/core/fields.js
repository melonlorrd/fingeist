// Turns form input into the fields of new change records, checked with the same rules records.js
// reads them with.

import {formatMoney, parseMoney} from './money.js';
import {
    parseAccount,
    parseCategory,
    parseMonthStart,
    parseRecurring,
    parseThresholds,
    parseTransfer,
    parseTxn,
    requiredText,
} from './records.js';

function splitTags(value) {
    return String(value ?? '')
        .split(';')
        .map((t) => t.trim())
        .filter(Boolean);
}

// Whole numbers grouped as 1,234,567 or 12,34,567.
const GROUPED = /^[+-]?(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d*)?$/;

function parseTerm(term, decimals) {
    if (term.includes(',') && !GROUPED.test(term)) {
        throw new Error('Use commas only to group thousands, like 1,200 or 1,00,000, and a point for decimals, like 12.50');
    }
    return parseMoney(term.replaceAll(',', ''), decimals);
}

/**
 * Reads an amount typed in a form: spaces, grouping commas and a currency symbol are ignored, and
 * "120+45.5" and "720-40" add up. Returns minor units; throws a message for the form.
 */
export function parseAmountInput(input, decimals) {
    const cleaned = String(input ?? '')
        .replace(/\s/g, '')
        .replace(/^[^\d+.,-]+/, '');
    if (cleaned === '') {
        throw new Error('Enter an amount');
    }
    if (!/^[+-]?[^+-]+([+-][^+-]+)*$/.test(cleaned)) {
        throw new Error(`invalid amount "${input}"`);
    }
    return (cleaned.match(/[+-]?[^+-]+/g) ?? []).reduce((sum, term) => sum + parseTerm(term, decimals), 0n);
}

/** Fields for a transaction from checked form input. amount is signed minor units; a negative split part is a discount. */
export function txnFields(input, decimals) {
    const fields = {
        time: input.time,
        amount: formatMoney(input.amount, decimals),
        account: String(input.account ?? ''),
        category: String(input.category ?? ''),
        merchant: String(input.merchant ?? '').trim(),
        note: String(input.note ?? '').trim(),
        tags: Array.isArray(input.tags) ? input.tags : splitTags(input.tags),
        intent: input.amount < 0n ? (input.intent ?? '') : '',
        refund: input.amount > 0n && input.refund === true,
        splits: (input.splits ?? []).map((s) => ({
            category: s.category ?? '',
            person: s.person ?? '',
            amount: formatMoney(s.amount, decimals),
            ...(s.intent ? {intent: s.intent} : {}),
            ...(String(s.note ?? '').trim() ? {note: String(s.note).trim()} : {}),
        })),
    };
    if (input.recurring) {
        fields.recurring = input.recurring;
    }
    parseTxn('check', fields, decimals);
    return fields;
}

export function transferFields(input, decimals) {
    const fields = {
        time: input.time,
        amount: formatMoney(input.amount, decimals),
        from: String(input.from ?? ''),
        to: String(input.to ?? ''),
        note: String(input.note ?? '').trim(),
    };
    if (input.recurring) {
        fields.recurring = input.recurring;
    }
    parseTransfer('check', fields, decimals);
    return fields;
}

/** A new project's fixed details, checked. */
export function projectMeta({name, currency, decimals, created}) {
    const meta = {
        name: String(name ?? '').trim(),
        currency: String(currency ?? '')
            .trim()
            .toUpperCase(),
        decimals,
        ...(created ? {created} : {}),
    };
    if (!meta.name || !/^[A-Z]{3,8}$/.test(meta.currency) || !Number.isInteger(decimals) || decimals < 0 || decimals > 4) {
        throw new Error('Enter a project name, a currency code such as INR, and 0 to 4 decimal places');
    }
    return meta;
}

export function categoryFields(input) {
    const fields = {name: String(input.name ?? '').trim(), color: String(input.color ?? '')};
    parseCategory('check', fields);
    return fields;
}

export function accountFields(input, decimals) {
    const opening = parseAmountInput(String(input.opening ?? '').trim() || '0', decimals);
    const fields = {name: String(input.name ?? '').trim(), opening: formatMoney(opening, decimals), kind: input.kind ?? 'own'};
    parseAccount('check', fields, decimals);
    return fields;
}

export function budgetFields(input, decimals) {
    const amount = parseAmountInput(input.amount, decimals);
    if (amount <= 0n) {
        throw new Error('A budget must be more than zero');
    }
    return {amount: formatMoney(amount, decimals)};
}

export function recurringFields(input, decimals) {
    const fields = {
        entry: input.entry,
        template: input.template,
        every: input.every,
        start: input.start,
        until: input.until ?? '',
        paused: input.paused === true,
    };
    parseRecurring('check', fields, decimals);
    return fields;
}

/** Fields of the project settings record from the settings form. */
export function settingsFields(input, decimals) {
    const thresholds = parseThresholds(input.thresholds.map((t) => String(t).trim()).filter(Boolean), decimals);
    return {
        name: requiredText(input.name, 'project name'),
        thresholds: thresholds.map((a) => formatMoney(a, decimals)),
        monthStart: parseMonthStart(Number(input.monthStart)),
    };
}
