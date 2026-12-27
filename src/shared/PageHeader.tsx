import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";

interface Props {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  children?: ReactNode;
}

export default function PageHeader({ title, eyebrow, description, back, children }: Props) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <p className="mb-1 flex items-center gap-2 text-sm font-semibold accent">{eyebrow}</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 text-lg font-bold wrap-anywhere text-gray-900 min-[360px]:text-xl sm:text-2xl dark:text-white">
            {title}
          </h1>
          {back && (
            <Link to={back.to} className="btn-secondary gap-1.5 whitespace-nowrap px-2.5 text-xs min-[360px]:text-sm sm:px-4">
              <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {back.label}
            </Link>
          )}
        </div>
        {description && (
          <p className="mt-1 text-sm leading-relaxed text-pretty text-gray-600 dark:text-gray-300">
            {description}
          </p>
        )}
      </div>
      {children}
    </header>
  );
}
