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
 * Submit-only search input (Enter or Search button) to preserve YouTube API quota.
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
          title="Back to playlists"
          aria-label="Back to playlists"
          className="surface-subtle flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-[#A1A1AA] transition-colors duration-150 hover:text-[#F4F4F5]"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
        </button>
      )}

      <div className="relative flex-1">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
          strokeWidth={1.5}
        />
        <input
          type="search"
          suppressHydrationWarning
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder="Search songs, artists, or mixes..."
          aria-label="Search tracks"
          className="h-11 w-full rounded-[12px] border border-white/[0.08] bg-white/[0.04] pl-10 pr-9 text-sm text-[#F4F4F5] placeholder:text-[#71717A] transition-colors duration-150 hover:border-white/20"
        />
        {(inputValue || activeQuery) && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[8px] p-1 text-[#71717A] transition-colors hover:bg-white/[0.08] hover:text-[#F4F4F5]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        )}
      </div>

      <button
        type="submit"
        suppressHydrationWarning
        disabled={searching || !inputValue.trim()}
        className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-[12px] bg-[#F4F4F5] px-4 text-sm font-medium text-[#0B0B0D] transition-[opacity] duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
      >
        {searching ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : 'Search'}
      </button>
    </form>
  );
}
