'use client';

import { useState, useRef, useEffect } from 'react';
import { ChevronDown, Search, X, Check } from 'lucide-react';

export interface Option {
  value: string;
  label: string;
}

export interface SearchableSelectProps {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  allowCustom?: boolean;
  disabled?: boolean;
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder,
  allowCustom = false,
  disabled = false,
}: SearchableSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const safeSearch = search.toLowerCase();
  const filteredOptions = options.filter((opt) =>
    (opt.label || '').toLowerCase().includes(safeSearch)
  );

  const selectedOption = options.find((opt) => opt.value === value);
  const displayValue = selectedOption?.label || value || '';

  // Focus search input when dropdown opens
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [isOpen]);

  // Handle outside click
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (allowCustom && search.trim()) {
          const exactMatch = options.find(
            (opt) => (opt.label || '').toLowerCase() === search.trim().toLowerCase()
          );
          onChange(exactMatch ? exactMatch.value : search.trim());
        }
        setIsOpen(false);
        setSearch('');
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, search, options, allowCustom, onChange]);

  const handleToggleOpen = () => {
    if (disabled) return;
    const next = !isOpen;
    setIsOpen(next);
    if (next) {
      setHighlightedIndex(0);
      // When re-opening with an existing custom value, populate search so editing doesn't wipe it
      setSearch(allowCustom && value && !selectedOption ? value : '');
    } else {
      setSearch('');
    }
  };

  const handleSelect = (optionValue: string) => {
    onChange(optionValue);
    setIsOpen(false);
    setSearch('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.min(prev + 1, Math.max(0, filteredOptions.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (
        filteredOptions.length > 0 &&
        highlightedIndex >= 0 &&
        highlightedIndex < filteredOptions.length
      ) {
        handleSelect(filteredOptions[highlightedIndex].value);
      } else if (allowCustom && search.trim()) {
        handleSelect(search.trim());
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // Cancel without committing partial typed text
      setIsOpen(false);
      setSearch('');
    }
  };

  return (
    <div ref={containerRef} className="relative mb-4 w-full">
      <button
        type="button"
        disabled={disabled}
        onClick={handleToggleOpen}
        className={`w-full px-4 py-3 border border-gray-300 rounded-lg flex items-center justify-between text-left focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all shadow-sm ${
          disabled ? 'bg-gray-100 cursor-not-allowed opacity-60' : 'bg-white cursor-pointer'
        }`}
      >
        <span
          className={`truncate text-sm ${
            displayValue ? 'text-gray-900 font-medium' : 'text-gray-400'
          }`}
        >
          {displayValue || placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 text-gray-400 transition-transform flex-shrink-0 ml-2 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && !disabled && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute z-50 w-full mt-1.5 bg-white border border-gray-300 rounded-xl shadow-2xl max-h-64 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        >
          <div className="relative border-b border-gray-200 bg-gray-50/50 p-2">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setHighlightedIndex(0);
              }}
              onKeyDown={handleKeyDown}
              onClick={(e) => {
                e.stopPropagation();
                inputRef.current?.focus();
              }}
              onMouseDown={(e) => e.stopPropagation()}
              placeholder={allowCustom ? 'Search or type new...' : 'Search...'}
              className="w-full pl-8 pr-8 py-2 bg-white border border-gray-200 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
            {(search || (allowCustom && value)) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  if (allowCustom) {
                    onChange('');
                  }
                  inputRef.current?.focus();
                }}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div ref={listRef} className="max-h-48 overflow-y-auto divide-y divide-gray-100">
            {allowCustom &&
              search.trim() &&
              !options.some(
                (opt) => (opt.label || opt.value).toLowerCase() === search.trim().toLowerCase()
              ) && (
                <div className="px-4 py-2.5 bg-blue-50/60">
                  <button
                    type="button"
                    onClick={() => handleSelect(search.trim())}
                    className="w-full text-left text-blue-700 hover:text-blue-800 font-semibold text-sm cursor-pointer"
                  >
                    + Add &quot;{search.trim()}&quot;
                  </button>
                </div>
              )}
            {filteredOptions.length === 0 ? (
              <div className="px-4 py-4 text-gray-500 text-center text-sm">
                <span>No matching options</span>
              </div>
            ) : (
              filteredOptions.map((option, index) => {
                const isSelected = option.value === value;
                const isHighlighted = index === highlightedIndex;
                return (
                  <div
                    key={`${option.value}-${index}`}
                    onClick={() => handleSelect(option.value)}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    className={`px-4 py-2.5 text-sm cursor-pointer flex items-center justify-between transition-colors ${
                      isSelected
                        ? 'bg-blue-50 text-blue-900 font-medium'
                        : isHighlighted
                        ? 'bg-gray-100 text-gray-900'
                        : 'text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <span className="truncate">{option.label || option.value}</span>
                    {isSelected && <Check className="h-4 w-4 text-blue-600 flex-shrink-0 ml-2" />}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
export default SearchableSelect;
