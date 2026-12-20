/* Read-only closing diagnostics and settlement review. Never writes to the books. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SumloraBookkeepingIntelligence = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(value + 'T00:00:00Z').toJSON()?.slice(0, 10) === value;
  const cents = value => {
    if (typeof value !== 'number' && typeof value !== 'string') throw new Error('Invalid amount.');
    const s = String(value).trim();
    if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(s)) throw new Error('Amounts must have at most two decimals.');
    const n = Math.round(Number(s) * 100);
    if (!Number.isSafeInteger(n)) throw new Error('Amount is too large.');
    return n;
  };
  const list = v => Array.isArray(v) ? v : [];
  function closeReview(state, end) {
    if (!validDate(end)) throw new Error('Choose a valid closing date.');
    const accounts = new Map(list(state.accounts).map(a => [a.id, a]));
    const entries = list(state.entries);
    const issues = [], entryIds = new Set(), balances = new Map();
    let debit = 0, credit = 0, count = 0;
    for (const e of entries) {
      if (!validDate(e.date)) { issues.push({ code: 'invalid-date', id: e.id }); continue; }
      if (e.date > end) continue;
      count++;
      if (entryIds.has(e.id)) issues.push({ code: 'duplicate-entry-id', id: e.id });
      entryIds.add(e.id);
      let d = 0, c = 0, valid = true;
      for (const l of list(e.lines)) {
        if (!accounts.has(l.account)) issues.push({ code: 'missing-account', id: e.id, account: l.account });
        try {
          const ld = cents(l.debit), lc = cents(l.credit);
          if (ld < 0 || lc < 0 || (ld && lc)) throw new Error('Invalid journal line.');
          d += ld; c += lc;
          balances.set(l.account, (balances.get(l.account) || 0) + ld - lc);
        } catch (_) { valid = false; issues.push({ code: 'invalid-amount', id: e.id }); }
      }
      if (list(e.lines).length < 2) issues.push({ code: 'too-few-lines', id: e.id });
      if (valid && d !== c) issues.push({ code: 'unbalanced-entry', id: e.id, difference: d - c });
      debit += d; credit += c;
    }
    const recon = [...accounts.values()].filter(a => ['bank', 'card'].includes(a.detail) && (a.active !== false || balances.get(a.id))).map(a => {
      const latest = list(state.recons).filter(r => r.account === a.id && validDate(r.statementDate) && r.statementDate <= end)
        .sort((a, b) => b.statementDate.localeCompare(a.statementDate) || (b.completedAt || 0) - (a.completedAt || 0))[0];
      return { id: a.id, name: a.name, statementDate: latest?.statementDate || '', exactDate: latest?.statementDate === end };
    });
    const pendingBank = list(state.bankTxns).filter(b => b.status === 'new' && validDate(b.date) && b.date <= end);
    const undatedBank = list(state.bankTxns).filter(b => b.status === 'new' && !validDate(b.date));
    const receipts = list(state.receipts).filter(r => r.status === 'inbox');
    const questions = list(state.questions).filter(q => q.status !== 'resolved');
    return {
      end, count, debit, credit, issues, recon, pendingBank: pendingBank.length, undatedBank: undatedBank.length,
      receiptInbox: receipts.length, failedReceipts: receipts.filter(r => r.readStatus === 'failed').length,
      openQuestions: questions.length,
      controlBalances: [...accounts.values()].filter(a => ['ar', 'ap'].includes(a.detail)).map(a => ({
        name: a.name, detail: a.detail, cents: (balances.get(a.id) || 0) * (a.detail === 'ap' ? -1 : 1)
      }))
    };
  }
  // Explicit normalized worksheet, not a vendor-specific API. Each row represents one CAD payout.
  function settlementRows(input) {
    if (typeof input !== 'string' || input.length > 300000) throw new Error('Use a text worksheet of at most 300 KB.');
    const lines = input.trim().split(/\r?\n/).filter(s => s.trim());
    if (lines.length < 2 || lines.length > 1001) throw new Error('Enter 1–1,000 settlement rows.');
    const header = 'date,reference,sales,tax,tips,refunds,fees,net';
    if (lines.shift().trim().toLowerCase() !== header) throw new Error('Expected header: ' + header);
    const seen = new Set();
    return lines.map((line, i) => {
      const row = line.split(',').map(v => v.trim());
      if (row.length !== 8) throw new Error('Row ' + (i + 2) + ': expected eight comma-separated fields; no quoted fields.');
      const [date, reference, ...amounts] = row;
      if (!validDate(date) || !/^[A-Za-z0-9._:-]{1,80}$/.test(reference)) throw new Error('Row ' + (i + 2) + ': invalid payout date or reference.');
      if (seen.has(reference)) throw new Error('Duplicate payout reference: ' + reference);
      seen.add(reference);
      const [sales, tax, tips, refunds, fees, net] = amounts.map(cents);
      if ([sales, tax, tips, refunds, fees].some(n => n < 0)) throw new Error('Sales, tax, tips, refunds and fees must be non-negative.');
      const expected = sales + tax + tips - refunds - fees;
      return { date, reference, sales, tax, tips, refunds, fees, net, expected, difference: net - expected };
    });
  }
  function settlementMatches(rows, bankTxns, account) {
    if (!account || account.detail !== 'bank' || (account.currency && account.currency !== 'CAD')) throw new Error('Select a CAD bank account.');
    const candidates = list(bankTxns).filter(b => b.account === account.id && b.status !== 'excluded' && validDate(b.date));
    const result = rows.map(r => {
      const matches = r.difference ? [] : candidates.filter(b => {
        if (Math.abs(Date.parse(b.date) - Date.parse(r.date)) > 3 * 86400000) return false;
        try { return cents(b.amount) === r.net; } catch (_) { return false; }
      });
      return { ...r, matches: matches.map(b => ({ id: b.id, date: b.date, status: b.status })), status: r.difference ? 'variance' : matches.length === 1 ? 'candidate' : matches.length ? 'ambiguous' : 'missing' };
    });
    // One bank line must never be presented as a unique candidate for two payouts.
    const usage = new Map();
    for (const r of result) for (const m of r.matches) usage.set(m.id, (usage.get(m.id) || 0) + 1);
    for (const r of result) if (r.matches.some(m => usage.get(m.id) > 1)) r.status = 'ambiguous';
    return result;
  }
  function groupMetrics(rows) {
    const available = list(rows).filter(r => !r.locked && !r.billingRequired);
    const totals = { revenue: 0, costOfSales: 0, operatingExpenses: 0, expenses: 0, netIncome: 0, closed: 0 };
    for (const r of available) {
      for (const k of ['revenue', 'costOfSales', 'operatingExpenses', 'expenses', 'netIncome']) {
        if (!Number.isSafeInteger(r[k])) throw new Error('Invalid group report amount.');
        totals[k] += r[k];
      }
      if (r.closed) totals.closed++;
    }
    return { ...totals, grossProfit: totals.revenue - totals.costOfSales, available: available.length, total: list(rows).length,
      grossMargin: totals.revenue > 0 ? (totals.revenue - totals.costOfSales) / totals.revenue : null };
  }
  // A versioned, local working-paper diagnostic, not a finalized engagement
  // or historical aging report. Keep identifiers so exceptions can be traced.
  function workingPaper(state, end) {
    const review = closeReview(state, end);
    return { format: 'sumlora-closing-diagnostics', version: 1, currency: 'CAD',
      companyId: String(state.companyId || ''), company: String(state.company?.name || ''), revision: state.rev ?? null,
      basis: 'posted-ledger-through-cutoff', status: 'preliminary-not-signed-off', review,
      manualChecks: ['Dated A/R and A/P aging against GL','Bank statement evidence and outstanding items',
        'Sales tax returns and liability accounts','Inventory and fixed assets','Accruals and adjusting entries','Independent reviewer sign-off'] };
  }
  // Portable JSON backups are data, not executable code. No restore or network
  // request, no contents echoed. Attachments may require separate binary files.
  function backupPreflight(body) {
    if (!body || body.format !== 'tally-books-backup' || body.version !== 1 || !body.company ||
        typeof body.company.name !== 'string' || !Array.isArray(body.accounts) || !Array.isArray(body.entries)) {
      throw new Error('Expected a version 1 Sumlora backup with company, accounts and entries.');
    }
    const collections = ['accounts','entries','contacts','docs','bankTxns','recons','filings','employees','payruns','receipts','attachments','engagements'];
    const counts = {}, warnings = [];
    for (const name of collections) {
      const items = body[name];
      if (items === undefined) { counts[name] = null; continue; }
      if (!Array.isArray(items) || items.some(r => !r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id)) throw new Error('Malformed ' + name + ' collection.');
      counts[name] = items.length;
      if (new Set(items.map(r => r.id)).size !== items.length) warnings.push('Duplicate IDs in ' + name + '.');
    }
    const result = closeReview(body, '9999-12-31');
    if (result.issues.length) warnings.push('Ledger exceptions: ' + result.issues.length + '.');
    if (result.debit !== result.credit) warnings.push('Ledger debits and credits do not balance.');
    const evidence = (counts.receipts || 0) + (counts.attachments || 0);
    if (evidence) warnings.push('Receipt/attachment metadata found; binary files must be verified separately.');
    if (counts.engagements === null) warnings.push('No engagement collection in this backup.');
    return { version: 1, exportedAt: typeof body.exportedAt === 'string' ? body.exportedAt.slice(0, 30) : '', counts,
      debit: result.debit, credit: result.credit, ledgerIssues: result.issues.length, warnings,
      status: 'structure-only-not-restored' };
  }
  return { validDate, cents, closeReview, settlementRows, settlementMatches, groupMetrics, workingPaper, backupPreflight };
});
