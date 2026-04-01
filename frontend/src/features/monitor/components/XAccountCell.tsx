import { externalLinkClass } from "./monitor-table.utils";

interface XAccountCellProps {
  twitterUrl: string | null;
  twitterHandle: string | null;
}

export const XAccountCell: React.FC<XAccountCellProps> = ({ twitterUrl, twitterHandle }) => {
  if (!twitterUrl) return <span className="text-xs text-white/25">&mdash;</span>;

  return (
    <a
      href={twitterUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      className={externalLinkClass}
    >
      {twitterHandle ? `@${twitterHandle}` : "Community"}
    </a>
  );
};
