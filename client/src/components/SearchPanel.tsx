'use client';

import { useState } from 'react';
import { Search, X, Loader2, ArrowLeft } from 'lucide-react';

interface SearchPanelProps {
  onSubmitSearch: (query: string) => Promise<void>;
  onClearSearch: () => void;
  searching: boolean;
  activeQuery: string | null;
}

/**
 * Strictly submit-only search bar (Enter or Search button).
 * Never triggers API requests on keystroke changes to protect YouTube Data API v3 quota.
 */
export function SearchPanel({
  onSubmitSearch,
  onClearSearch,
  searching,
  activeQuery,
}: SearchPanelProps) {
  const [inputValue, setInputValue] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) {
      onClearSearch();
      return;
    }
    void onSubmitSearch(trimmed);
  };

  const handleClear = () => {
    setInputValue('');
    onClearSearch();
  };

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-2">
      {activeQuery && (
        <button
          type="button"
          onClick={handleClear}
          title="Back to Trending"
          aria-label="Back to Trending"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-zinc-900/80 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
      )}

      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input
          type="search"
          suppressHydrationWarning
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder="Search songs, artists, or mixes (press Enter)..."
          className="h-11 w-full rounded-2xl border border-white/10 bg-zinc-900/75 pl-11 pr-10 text-sm text-zinc-100 placeholder:text-zinc-500 transition focus:border-emerald-500/60 focus:bg-zinc-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
        />
        {(inputValue || activeQuery) && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear search"
            className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <button
        type="submit"
        suppressHydrationWarning
        disabled={searching || !inputValue.trim()}
        className="flex h-11 items-center gap-2 rounded-2xl bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
      >
        {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Search'}
      </button>
    </form>
  );
}
