import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type { ProfileSuggestion } from '../types/live';
import { formatCompactNumber } from '../utils/format';
import { Avatar } from './Avatar';

interface ProfileSearchProps {
  value: string;
  isLoading: boolean;
  onChange: (next: string) => void;
  onSubmitUsername: (username: string) => void;
}

export function ProfileSearch({
  value,
  isLoading,
  onChange,
  onSubmitUsername,
}: ProfileSearchProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [suggestions, setSuggestions] = useState<ProfileSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [hasSearchedSuggest, setHasSearchedSuggest] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const normalizedQuery = value.trim().replace(/^@+/, '');

  useEffect(() => {
    if (normalizedQuery.length < 2 || /tiktok\.com\//i.test(value)) {
      setSuggestions([]);
      setSuggestLoading(false);
      setHasSearchedSuggest(false);
      setHighlightedIndex(-1);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSuggestLoading(true);
      try {
        const res = await fetch(
          `/api/profiles/suggest?q=${encodeURIComponent(normalizedQuery)}`,
          { signal: controller.signal }
        );
        if (!res.ok) {
          setSuggestions([]);
          setHasSearchedSuggest(true);
          return;
        }
        const json = (await res.json()) as { suggestions?: ProfileSuggestion[] };
        const items = Array.isArray(json.suggestions)
          ? json.suggestions.filter((s) => s.isLive)
          : [];
        setSuggestions(items);
        setHasSearchedSuggest(true);
        setHighlightedIndex(-1);
        setDropdownOpen(true);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSuggestions([]);
      } finally {
        setSuggestLoading(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [normalizedQuery, value]);

  useEffect(() => {
    const onOutsideClick = (evt: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(evt.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const handleSelect = (profile: ProfileSuggestion) => {
    setDropdownOpen(false);
    setHighlightedIndex(-1);
    onChange(profile.uniqueId);
    onSubmitUsername(profile.uniqueId);
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (highlightedIndex >= 0 && suggestions[highlightedIndex]) {
      handleSelect(suggestions[highlightedIndex]);
      return;
    }
    if (!value.trim()) {
      inputRef.current?.focus();
      return;
    }
    setDropdownOpen(false);
    onSubmitUsername(value);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
      setHighlightedIndex(-1);
    }
  };

  const showSuggestions =
    dropdownOpen &&
    normalizedQuery.length >= 2 &&
    (suggestions.length > 0 || (hasSearchedSuggest && !suggestLoading));

  return (
    <div ref={containerRef} className="relative w-full">
      <form onSubmit={handleFormSubmit} className="flex items-center gap-2 w-full">
        <div className="relative flex-1 flex items-center bg-[#111114] border border-white/[0.1] focus-within:border-white/30 rounded-xl transition-colors">
          <span
            aria-hidden="true"
            className="pl-3.5 pr-1 text-sm font-mono text-zinc-500 select-none"
          >
            @
          </span>
          <input
            ref={inputRef}
            type="text"
            value={value}
            onFocus={() => {
              if (suggestions.length > 0) setDropdownOpen(true);
            }}
            onChange={(e) => {
              onChange(e.target.value);
              setDropdownOpen(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder="nome ou @usuário ao vivo"
            aria-label="Nome de usuário do TikTok"
            aria-autocomplete="list"
            aria-expanded={showSuggestions}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="w-full min-h-[46px] bg-transparent pr-16 text-sm sm:text-[15px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          <div className="absolute right-1.5 flex items-center gap-0.5">
            {suggestLoading ? (
              <span
                aria-label="Buscando criadores ao vivo"
                className="p-2 text-zinc-500 flex items-center justify-center"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              </span>
            ) : null}

            {value.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setSuggestions([]);
                  setHasSearchedSuggest(false);
                  setDropdownOpen(false);
                  inputRef.current?.focus();
                }}
                aria-label="Limpar usuário"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            ) : null}
          </div>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="min-h-[46px] px-5 rounded-xl bg-zinc-100 hover:bg-white disabled:opacity-60 text-zinc-950 text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isLoading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Search className="w-4 h-4" />
          )}
          <span>Buscar</span>
        </button>
      </form>

      {showSuggestions ? (
        <div
          role="listbox"
          aria-label="Criadores ao vivo encontrados"
          className="subtle-scroll absolute left-0 right-0 top-[calc(100%+6px)] z-40 max-h-[340px] overflow-y-auto rounded-xl bg-[#111114]/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl divide-y divide-white/[0.06]"
        >
          {suggestions.length === 0 ? (
            <div className="px-4 py-3 text-xs text-zinc-400">
              Nenhuma transmissão ao vivo encontrada para “{normalizedQuery}” na busca pública agora.
            </div>
          ) : (
            suggestions.map((profile, idx) => (
              <button
                key={profile.uniqueId}
                type="button"
                role="option"
                aria-selected={idx === highlightedIndex}
                onClick={() => handleSelect(profile)}
                className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                  idx === highlightedIndex ? 'bg-white/[0.09]' : 'hover:bg-white/[0.06]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={profile.avatarUrl}
                    name={profile.nickname}
                    sizeClass="w-9 h-9"
                    textSizeClass="text-xs"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-100 truncate">
                      {profile.nickname}
                    </p>
                    <p className="text-xs font-mono text-zinc-400 truncate">
                      @{profile.uniqueId}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-semibold text-rose-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                  <span>AO VIVO</span>
                  {typeof profile.viewerCount === 'number' ? (
                    <span className="font-mono tabular-nums text-zinc-400 font-normal">
                      {formatCompactNumber(profile.viewerCount)}
                    </span>
                  ) : null}
                </div>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
