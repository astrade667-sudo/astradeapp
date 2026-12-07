'use client';

import { LayoutGrid, List } from "lucide-react";
import { Button } from "@/components/ui/button";

export type ViewMode = "grid" | "list";

interface ViewToggleProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}

export function ViewToggle({ value, onChange }: ViewToggleProps) {
  return (
    <div className="inline-flex gap-1 rounded-lg bg-gray-800 p-1">
      <Button
        size="sm"
        onClick={() => onChange("grid")}
        className={value === "grid"
          ? "bg-yellow-400 text-gray-900 hover:bg-yellow-500"
          : "bg-transparent text-gray-400 hover:bg-gray-700 hover:text-gray-200"}
      >
        <LayoutGrid className="h-4 w-4" />
        <span className="ml-2 hidden sm:inline">Grid</span>
      </Button>
      <Button
        size="sm"
        onClick={() => onChange("list")}
        className={value === "list"
          ? "bg-yellow-400 text-gray-900 hover:bg-yellow-500"
          : "bg-transparent text-gray-400 hover:bg-gray-700 hover:text-gray-200"}
      >
        <List className="h-4 w-4" />
        <span className="ml-2 hidden sm:inline">List</span>
      </Button>
    </div>
  );
}
