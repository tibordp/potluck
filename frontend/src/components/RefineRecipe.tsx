import { type FormEvent, useEffect, useState } from 'react';
import { refineRecipe } from '../api';
import { diffLines } from '../helpers';
import type { ParsedRecipe, RefineRecipeInput } from '../types';

const SUGGESTIONS = [
  'Make it vegetarian',
  'Double the recipe',
  'Make it spicier',
  'Add a marinating step',
  'Simplify the steps',
];

function proposalToInput(p: ParsedRecipe): RefineRecipeInput {
  return {
    name: p.name,
    description: p.description,
    servings: p.servings,
    prep_time_minutes: p.prep_time_minutes,
    cook_time_minutes: p.cook_time_minutes,
    instructions: p.instructions,
    tags: p.tags,
    freezable: p.freezable,
    ingredients: p.ingredients.map((pi) => ({
      name: pi.name,
      amount: pi.amount,
      unit: pi.unit,
    })),
  };
}

type IngStatus = 'same' | 'changed' | 'added' | 'removed';
interface IngRow {
  status: IngStatus;
  name: string;
  amount: number;
  unit: string;
  oldAmount?: number;
  oldUnit?: string;
}

const norm = (s: string) => s.trim().toLowerCase();
const sameAmount = (a: number, b: number) => Math.abs(a - b) < 1e-6;

function diffIngredients(base: RefineRecipeInput, proposal: ParsedRecipe): IngRow[] {
  const original = base.ingredients;
  const rows: IngRow[] = [];
  const matched = new Set<number>();

  for (const pi of proposal.ingredients) {
    const idx = original.findIndex((o, i) => !matched.has(i) && norm(o.name) === norm(pi.name));
    if (idx === -1) {
      rows.push({ status: 'added', name: pi.name, amount: pi.amount, unit: pi.unit });
      continue;
    }
    matched.add(idx);
    const o = original[idx];
    const changed = !sameAmount(o.amount, pi.amount) || norm(o.unit) !== norm(pi.unit);
    rows.push({
      status: changed ? 'changed' : 'same',
      name: pi.name,
      amount: pi.amount,
      unit: pi.unit,
      oldAmount: o.amount,
      oldUnit: o.unit,
    });
  }

  original.forEach((o, i) => {
    if (!matched.has(i)) {
      rows.push({ status: 'removed', name: o.name, amount: o.amount, unit: o.unit });
    }
  });

  return rows;
}

interface FieldChange {
  label: string;
  before: string;
  after: string;
}

function diffFields(base: RefineRecipeInput, proposal: ParsedRecipe): FieldChange[] {
  const fields: FieldChange[] = [];
  const add = (label: string, before: unknown, after: unknown) => {
    const b = before == null || before === '' ? '—' : String(before);
    const a = after == null || after === '' ? '—' : String(after);
    if (b !== a) fields.push({ label, before: b, after: a });
  };
  add('Name', base.name, proposal.name);
  add('Description', base.description, proposal.description);
  add('Servings', base.servings, proposal.servings);
  add('Prep time', base.prep_time_minutes, proposal.prep_time_minutes);
  add('Cook time', base.cook_time_minutes, proposal.cook_time_minutes);
  add('Freezable', base.freezable ? 'yes' : 'no', proposal.freezable ? 'yes' : 'no');
  add('Tags', base.tags.join(', '), proposal.tags.join(', '));
  return fields;
}

export default function RefineRecipe({
  current,
  onApply,
  onClose,
}: {
  current: RefineRecipeInput;
  onApply: (proposal: ParsedRecipe) => void | Promise<void>;
  onClose: () => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [proposal, setProposal] = useState<ParsedRecipe | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const [rejection, setRejection] = useState<{ reason: string; hard: boolean } | null>(null);
  const [override, setOverride] = useState(false);
  const [ack, setAck] = useState(false);

  const busy = loading || applying;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const runRefine = async (text: string, ovr: boolean) => {
    if (!text || busy) return;
    setLoading(true);
    setError('');
    try {
      const base = proposal ? proposalToInput(proposal) : current;
      const res = await refineRecipe(base, text, ovr);
      if (res.rejected) {
        setRejection({
          reason: res.reason ?? "This change doesn't seem like a good idea.",
          hard: ovr,
        });
        setAck(false);
      } else if (res.recipe) {
        setProposal(res.recipe);
        setHistory((h) => [...h, text]);
        setInstruction('');
        setRejection(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refine recipe');
    }
    setLoading(false);
  };

  const handleRefine = (e: FormEvent) => {
    e.preventDefault();
    runRefine(instruction.trim(), override);
  };

  const handleProceedAnyway = () => {
    setOverride(true);
    runRefine(instruction.trim(), true);
  };

  const handleApply = async () => {
    if (!proposal || busy) return;
    setApplying(true);
    setError('');
    try {
      await onApply(proposal);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply changes');
      setApplying(false);
    }
  };

  const fieldChanges = proposal ? diffFields(current, proposal) : [];
  const ingredientRows = proposal ? diffIngredients(current, proposal) : [];
  const instructionDiff = proposal ? diffLines(current.instructions, proposal.instructions) : [];
  const ingredientChanged = ingredientRows.some((r) => r.status !== 'same');
  const instructionsChanged = instructionDiff.some((l) => l.type !== 'same');
  const hasChanges = fieldChanges.length > 0 || ingredientChanged || instructionsChanged;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/40 p-2 sm:p-4 overflow-y-auto print:hidden"
      onClick={() => !busy && onClose()}
    >
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-3xl my-auto flex flex-col max-h-[95vh]"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <div>
            <h2 className="text-lg font-semibold text-gray-800">✨ Refine recipe</h2>
            <p className="text-sm text-gray-500">
              Describe a change and review it before applying.
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={busy}
            className="text-gray-400 hover:text-gray-600 text-xl leading-none disabled:opacity-40"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="px-6 py-4 overflow-y-auto">
          {error && (
            <div className="bg-red-50 text-red-600 text-sm px-4 py-3 rounded-lg mb-4 border border-red-100">
              {error}
            </div>
          )}

          {/* Instruction input */}
          <form onSubmit={handleRefine}>
            <textarea
              value={instruction}
              onChange={(e) => {
                setInstruction(e.target.value);
                if (rejection) setRejection(null);
              }}
              placeholder={
                proposal
                  ? 'Request another change…'
                  : 'e.g. Make it vegetarian, halve the salt, add a side salad…'
              }
              className="w-full border border-gray-200 rounded-xl px-4 py-3 h-24 focus:outline-none focus:ring-2 focus:ring-brand-300 focus:border-brand-300 transition-shadow text-sm"
              disabled={busy}
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setInstruction(s)}
                  disabled={busy}
                  className="text-xs px-2.5 py-1 rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors disabled:opacity-40"
                >
                  {s}
                </button>
              ))}
            </div>
            <button
              type="submit"
              disabled={busy || !instruction.trim()}
              className="mt-3 bg-gradient-to-r from-brand-500 to-brand-600 text-white px-5 py-2 rounded-lg font-medium hover:from-brand-600 hover:to-brand-700 transition-all shadow-sm disabled:opacity-50 text-sm"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <span className="animate-spin">✨</span> Thinking…
                </span>
              ) : proposal ? (
                '✨ Refine again'
              ) : (
                '✨ Refine'
              )}
            </button>
          </form>

          {/* Rejection */}
          {rejection && (
            <div
              className={`mt-4 rounded-xl border px-4 py-3 ${
                rejection.hard ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200'
              }`}
            >
              <div className="flex gap-2">
                <span className="text-lg leading-none">{rejection.hard ? '🚫' : '🤔'}</span>
                <div className="flex-1">
                  <p
                    className={`text-sm font-medium ${
                      rejection.hard ? 'text-red-800' : 'text-amber-800'
                    }`}
                  >
                    {rejection.hard ? "I can't make that change" : 'This sounds like a bad idea'}
                  </p>
                  <p
                    className={`text-sm mt-0.5 ${
                      rejection.hard ? 'text-red-700' : 'text-amber-700'
                    }`}
                  >
                    {rejection.reason}
                  </p>
                  {!rejection.hard && (
                    <div className="mt-3">
                      <label className="flex items-center gap-2 text-sm text-amber-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ack}
                          onChange={(e) => setAck(e.target.checked)}
                          className="h-4 w-4 rounded border-amber-300 text-brand-600 focus:ring-brand-300"
                        />
                        I know what I&apos;m doing
                      </label>
                      <button
                        type="button"
                        onClick={handleProceedAnyway}
                        disabled={!ack || busy}
                        className="mt-2 bg-amber-600 text-white px-4 py-1.5 rounded-lg font-medium text-sm hover:bg-amber-700 transition-colors disabled:opacity-40"
                      >
                        Proceed anyway
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* History */}
          {history.length > 0 && (
            <div className="mt-4">
              <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1.5">
                Changes requested
              </h3>
              <ol className="space-y-1">
                {history.map((h, i) => (
                  <li key={i} className="text-sm text-gray-600 flex gap-2">
                    <span className="text-brand-400">{i + 1}.</span>
                    {h}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {/* Diff */}
          {proposal && (
            <div className="mt-5 border-t border-gray-100 pt-5">
              {!hasChanges && (
                <p className="text-sm text-gray-500">
                  The proposal is identical to the current recipe. Try describing a different
                  change.
                </p>
              )}

              {fieldChanges.length > 0 && (
                <div className="mb-5">
                  <h3 className="font-semibold text-gray-700 mb-2 text-sm">Details</h3>
                  <div className="space-y-1.5">
                    {fieldChanges.map((f) => (
                      <div key={f.label} className="text-sm flex gap-2 flex-wrap items-baseline">
                        <span className="text-gray-500 w-24 shrink-0">{f.label}</span>
                        <span className="text-red-600 line-through">{f.before}</span>
                        <span className="text-gray-300">→</span>
                        <span className="text-green-700 font-medium">{f.after}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {ingredientChanged && (
                <div className="mb-5">
                  <h3 className="font-semibold text-gray-700 mb-2 text-sm">Ingredients</h3>
                  <div className="space-y-1">
                    {ingredientRows.map((r, i) => (
                      <div
                        key={i}
                        className={`flex items-baseline gap-2 text-sm rounded-lg px-3 py-1.5 ${
                          r.status === 'added'
                            ? 'bg-green-50'
                            : r.status === 'removed'
                              ? 'bg-red-50'
                              : r.status === 'changed'
                                ? 'bg-amber-50'
                                : ''
                        }`}
                      >
                        <span className="w-4 shrink-0 text-center">
                          {r.status === 'added' && <span className="text-green-600">+</span>}
                          {r.status === 'removed' && <span className="text-red-600">−</span>}
                          {r.status === 'changed' && <span className="text-amber-600">~</span>}
                        </span>
                        <span className="font-medium text-gray-700 whitespace-nowrap">
                          {r.status === 'changed' && !sameAmountUnit(r) ? (
                            <>
                              <span className="text-red-600 line-through">
                                {r.oldAmount} {r.oldUnit}
                              </span>{' '}
                              <span className="text-green-700">
                                {r.amount} {r.unit}
                              </span>
                            </>
                          ) : (
                            <span
                              className={
                                r.status === 'removed'
                                  ? 'text-red-600 line-through'
                                  : 'text-gray-700'
                              }
                            >
                              {r.amount} {r.unit}
                            </span>
                          )}
                        </span>
                        <span
                          className={`${
                            r.status === 'removed' ? 'text-red-600 line-through' : 'text-gray-700'
                          }`}
                        >
                          {r.name}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {instructionsChanged && (
                <div>
                  <h3 className="font-semibold text-gray-700 mb-2 text-sm">Instructions</h3>
                  <div className="text-sm font-mono leading-relaxed bg-gray-50 rounded-lg p-3 overflow-x-auto">
                    {instructionDiff.map((line, i) => (
                      <div
                        key={i}
                        className={`whitespace-pre-wrap ${
                          line.type === 'add'
                            ? 'bg-green-100 text-green-800'
                            : line.type === 'remove'
                              ? 'bg-red-100 text-red-700 line-through'
                              : 'text-gray-600'
                        }`}
                      >
                        <span className="select-none text-gray-400 mr-2">
                          {line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' '}
                        </span>
                        {line.text || ' '}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {proposal && (
          <div className="flex justify-end gap-2 px-6 py-4 border-t border-gray-100">
            <button
              onClick={onClose}
              disabled={busy}
              className="px-4 py-2 rounded-lg font-medium text-sm text-gray-600 hover:bg-gray-100 transition-colors disabled:opacity-40"
            >
              Discard
            </button>
            <button
              onClick={handleApply}
              disabled={busy || !hasChanges}
              className="px-5 py-2 rounded-lg font-medium text-sm bg-brand-600 text-white hover:bg-brand-700 transition-colors disabled:opacity-40"
            >
              {applying ? 'Applying…' : '✓ Apply changes'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function sameAmountUnit(r: IngRow): boolean {
  return (
    r.oldAmount != null &&
    sameAmount(r.oldAmount, r.amount) &&
    norm(r.oldUnit ?? '') === norm(r.unit)
  );
}
