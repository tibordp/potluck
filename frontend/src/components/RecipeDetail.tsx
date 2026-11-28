import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { deleteRecipe } from '../api';
import { useToast } from './Toast';
import { convertUnit, formatAmount, tagClasses, tagEmoji, useUnitSystem } from '../helpers';
import { useRecipe } from '../hooks';
import type { RecipeIngredient } from '../types';

function formatMultiplier(m: number): string {
  const glyphs: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
  return `${glyphs[m] ?? formatAmount(m)}×`;
}

// Dialog to rescale the whole recipe by entering how much of one ingredient
// you actually have/want to use.
function ScaleByIngredientDialog({
  ingredient,
  unitSystem,
  scale,
  onApply,
  onClose,
}: {
  ingredient: RecipeIngredient;
  unitSystem: ReturnType<typeof useUnitSystem>[0];
  scale: number;
  onApply: (scale: number) => void;
  onClose: () => void;
}) {
  // Displayed amount for a single batch (scale 1) — the basis for the ratio.
  const base = convertUnit(ingredient.amount, ingredient.unit, unitSystem);
  const current = convertUnit(ingredient.amount * scale, ingredient.unit, unitSystem);
  const [value, setValue] = useState(formatAmount(current.amount));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const desired = parseFloat(value);
  const valid = isFinite(desired) && desired > 0 && base.amount > 0;

  const apply = () => {
    if (!valid) return;
    onApply(desired / base.amount);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold text-gray-800 mb-1">Scale by ingredient</h2>
        <p className="text-sm text-gray-500 mb-4">
          How much <span className="font-medium text-gray-700">{ingredient.ingredient.name}</span>{' '}
          do you want to use? Everything else rescales to match.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="number"
              step="any"
              min="0"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-300"
            />
            <span className="text-sm text-gray-500 w-12">{base.unit}</span>
          </div>
          <div className="flex justify-end gap-2 mt-5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg font-medium text-sm text-gray-600 hover:bg-gray-100 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!valid}
              className="px-4 py-2 rounded-lg font-medium text-sm bg-brand-600 text-white hover:bg-brand-700 transition-colors disabled:opacity-40"
            >
              Rescale
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function useWakeLock() {
  const wakeLock = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (!('wakeLock' in navigator)) return;

    const request = () => {
      navigator.wakeLock.request('screen').then(
        (lock) => {
          wakeLock.current = lock;
        },
        () => {}
      );
    };

    request();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') request();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      wakeLock.current?.release();
      wakeLock.current = null;
    };
  }, []);
}

function DetailSkeleton() {
  return (
    <div className="max-w-3xl mx-auto">
      <div className="skeleton h-8 w-2/3 mb-3" />
      <div className="skeleton h-4 w-1/2 mb-6" />
      <div className="grid md:grid-cols-3 gap-6">
        <div>
          {[...Array(5)].map((_, i) => (
            <div key={i} className="skeleton h-4 w-full mb-2" />
          ))}
        </div>
        <div className="md:col-span-2">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="skeleton h-4 w-full mb-2" />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function RecipeDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: recipe, error } = useRecipe(id ? Number(id) : undefined);
  const [unitSystem, setUnitSystem] = useUnitSystem();
  const [scale, setScale] = useState(1);
  const [scaledId, setScaledId] = useState(id);
  const [scaleByIngredient, setScaleByIngredient] = useState<RecipeIngredient | null>(null);
  useWakeLock();

  // Reset scaling when switching to a different recipe.
  if (id !== scaledId) {
    setScaledId(id);
    setScale(1);
    setScaleByIngredient(null);
  }

  if (error)
    return (
      <div className="max-w-3xl mx-auto text-center py-16">
        <div className="text-6xl mb-4">📡</div>
        <h2 className="text-xl font-semibold text-gray-700 mb-2">Unable to load recipe</h2>
        <p className="text-gray-500">Check your connection and try again.</p>
      </div>
    );

  if (!recipe) return <DetailSkeleton />;

  const handleDelete = async () => {
    if (!confirm('Delete this recipe?')) return;
    await deleteRecipe(recipe.id);
    toast('Recipe deleted');
    navigate('/recipes');
  };

  const totalTime = (recipe.prep_time_minutes || 0) + (recipe.cook_time_minutes || 0);
  const targetServings = recipe.servings * scale;
  const setServings = (s: number) => setScale(Math.max(1, s) / recipe.servings);

  return (
    <div className="max-w-3xl mx-auto">
      {/* Header */}
      <div className="mb-2">
        <Link
          to="/recipes"
          className="text-sm text-brand-600 hover:text-brand-700 mb-2 inline-block print:hidden"
        >
          ← Back to recipes
        </Link>
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-3xl font-bold text-gray-800">{recipe.name}</h1>
            {recipe.description && (
              <p className="text-gray-500 mt-2 text-lg">{recipe.description}</p>
            )}
          </div>
          <div className="flex gap-2 shrink-0 print:hidden">
            <button
              onClick={() => window.print()}
              className="bg-gray-100 text-gray-600 px-4 py-2 rounded-lg font-medium hover:bg-gray-200 transition-colors text-sm"
            >
              Print
            </button>
            <Link
              to={`/recipes/${recipe.id}/edit`}
              className="bg-brand-50 text-brand-700 px-4 py-2 rounded-lg font-medium hover:bg-brand-100 transition-colors text-sm"
            >
              Edit
            </Link>
            <Link
              to={`/recipes/${recipe.id}/duplicate`}
              className="bg-brand-50 text-brand-700 px-4 py-2 rounded-lg font-medium hover:bg-brand-100 transition-colors text-sm"
            >
              Duplicate
            </Link>
            <button
              onClick={handleDelete}
              className="bg-red-50 text-red-600 px-4 py-2 rounded-lg font-medium hover:bg-red-100 transition-colors text-sm"
            >
              Delete
            </button>
          </div>
        </div>
      </div>

      {/* Meta badges */}
      <div className="flex items-center gap-3 mt-4 mb-6 flex-wrap">
        <div className="flex items-center gap-1.5 bg-gray-100 rounded-full px-3 py-1 text-sm text-gray-600">
          <span>👥</span> {formatAmount(targetServings)} servings
          {scale !== 1 && <span className="text-gray-400">({formatMultiplier(scale)})</span>}
        </div>
        {recipe.prep_time_minutes && (
          <div className="flex items-center gap-1.5 bg-blue-50 rounded-full px-3 py-1 text-sm text-blue-600">
            <span>⏱️</span> {recipe.prep_time_minutes}m prep
          </div>
        )}
        {recipe.cook_time_minutes && (
          <div className="flex items-center gap-1.5 bg-orange-50 rounded-full px-3 py-1 text-sm text-orange-600">
            <span>🔥</span> {recipe.cook_time_minutes}m cook
          </div>
        )}
        {totalTime > 0 && (
          <div className="flex items-center gap-1.5 bg-purple-50 rounded-full px-3 py-1 text-sm text-purple-600">
            <span>⏰</span> {totalTime}m total
          </div>
        )}
        {recipe.freezable && (
          <div className="flex items-center gap-1.5 bg-cyan-50 rounded-full px-3 py-1 text-sm text-cyan-600 font-medium">
            Freezable
          </div>
        )}
      </div>

      {/* Tags */}
      {recipe.tags.length > 0 && (
        <div className="flex gap-2 mb-6 flex-wrap">
          {recipe.tags.map((tag) => (
            <span
              key={tag}
              className={`text-sm px-3 py-1 rounded-full font-medium ${tagClasses(tag)}`}
            >
              {tagEmoji(tag)} {tag}
            </span>
          ))}
        </div>
      )}

      {/* Content */}
      <div className="grid md:grid-cols-3 gap-6">
        <div className="md:col-span-1">
          <div className="bg-brand-50 rounded-xl p-5 border border-brand-100">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-semibold text-brand-800">Ingredients</h2>
              <div className="flex bg-brand-100 rounded-lg p-0.5 text-xs print:hidden">
                <button
                  onClick={() => setUnitSystem('original')}
                  className={`px-2 py-0.5 rounded-md transition-colors ${
                    unitSystem === 'original'
                      ? 'bg-white text-brand-700 font-medium shadow-sm'
                      : 'text-brand-500 hover:text-brand-700'
                  }`}
                >
                  Original
                </button>
                <button
                  onClick={() => setUnitSystem('metric')}
                  className={`px-2 py-0.5 rounded-md transition-colors ${
                    unitSystem === 'metric'
                      ? 'bg-white text-brand-700 font-medium shadow-sm'
                      : 'text-brand-500 hover:text-brand-700'
                  }`}
                >
                  Metric
                </button>
              </div>
            </div>

            {/* Scale control */}
            <div className="flex items-center gap-2 mb-4 print:hidden">
              <span className="text-xs font-medium text-brand-600">Servings</span>
              <div className="flex items-center gap-1 ml-auto">
                <button
                  onClick={() => setServings(Math.ceil(targetServings) - 1)}
                  className="w-6 h-6 flex items-center justify-center rounded-md bg-brand-100 text-brand-600 hover:bg-brand-200 transition-colors disabled:opacity-40"
                  disabled={targetServings <= 1}
                  aria-label="Fewer servings"
                >
                  −
                </button>
                <span className="text-sm font-medium text-brand-700 w-10 text-center">
                  {formatAmount(targetServings)}
                </span>
                <button
                  onClick={() => setServings(Math.floor(targetServings) + 1)}
                  className="w-6 h-6 flex items-center justify-center rounded-md bg-brand-100 text-brand-600 hover:bg-brand-200 transition-colors"
                  aria-label="More servings"
                >
                  +
                </button>
              </div>
            </div>

            <ul className="space-y-2">
              {recipe.ingredients.map((ri) => {
                const converted = convertUnit(ri.amount * scale, ri.unit, unitSystem);
                return (
                  <li key={ri.id} className="flex items-baseline gap-2 text-sm">
                    {ri.amount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setScaleByIngredient(ri)}
                        title="Scale the recipe by this amount"
                        className="font-semibold text-brand-700 whitespace-nowrap underline decoration-dotted decoration-brand-300 underline-offset-2 hover:decoration-brand-500 print:no-underline"
                      >
                        {formatAmount(converted.amount)} {converted.unit}
                      </button>
                    ) : (
                      <span className="font-semibold text-brand-700 whitespace-nowrap">
                        {formatAmount(converted.amount)} {converted.unit}
                      </span>
                    )}
                    <span className="text-gray-700">{ri.ingredient.name}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        <div className="md:col-span-2">
          <div className="bg-white rounded-xl p-5 border border-gray-100">
            <h2 className="text-lg font-semibold text-gray-800 mb-3">Instructions</h2>
            <div className="prose prose-sm text-gray-700 whitespace-pre-wrap leading-relaxed">
              {recipe.instructions}
            </div>
          </div>
        </div>
      </div>

      {recipe.source_url && (
        <p className="mt-6 text-sm text-gray-400">
          Source:{' '}
          <a
            href={recipe.source_url}
            target="_blank"
            rel="noreferrer"
            className="text-brand-500 hover:text-brand-600 underline"
          >
            {recipe.source_url}
          </a>
        </p>
      )}

      {scaleByIngredient && (
        <ScaleByIngredientDialog
          ingredient={scaleByIngredient}
          unitSystem={unitSystem}
          scale={scale}
          onApply={setScale}
          onClose={() => setScaleByIngredient(null)}
        />
      )}
    </div>
  );
}
