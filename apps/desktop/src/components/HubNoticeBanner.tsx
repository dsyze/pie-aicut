import { AlertCircle, AlertTriangle, ExternalLink, Info, X } from "lucide-react";
import type { HubNoticeItem } from "../editor/hub-client";
import { useI18n } from "../i18n";
import { openExternalUrl } from "../tauri-bridge";

interface HubNoticeBannerProps {
  notices: HubNoticeItem[];
  onDismiss: (noticeId: number) => void;
}

const NOTICE_STYLES: Record<
  HubNoticeItem["level"],
  {
    wrapper: string;
    icon: string;
    cta: string;
  }
> = {
  info: {
    wrapper: "border-[#a8c7fa]/25 bg-[#151d2b] text-[#d6e4fc]",
    icon: "text-[#a8c7fa]",
    cta: "border-[#a8c7fa]/35 bg-[#1f2c44] text-[#a8c7fa] hover:bg-[#273856]",
  },
  warn: {
    wrapper: "border-[#fdd663]/30 bg-[#261f10] text-[#f7e7b4]",
    icon: "text-[#fdd663]",
    cta: "border-[#fdd663]/35 bg-[#362b14] text-[#fdd663] hover:bg-[#46381a]",
  },
  critical: {
    wrapper: "border-[#f28b82]/35 bg-[#2c1515] text-[#f6d6d3]",
    icon: "text-[#f28b82]",
    cta: "border-[#f28b82]/40 bg-[#3d1c1c] text-[#f28b82] hover:bg-[#4f2424]",
  },
};

function NoticeIcon(props: { level: HubNoticeItem["level"] }) {
  const cls = `h-3.5 w-3.5 shrink-0 ${NOTICE_STYLES[props.level].icon}`;
  if (props.level === "critical") return <AlertCircle className={cls} />;
  if (props.level === "warn") return <AlertTriangle className={cls} />;
  return <Info className={cls} />;
}

export function HubNoticeBanner(props: HubNoticeBannerProps) {
  const { t } = useI18n();
  if (props.notices.length === 0) return null;

  return (
    <div data-testid="hub-notice-banner" className="flex shrink-0 flex-col border-b border-white/[0.06]">
      {props.notices.map((notice) => {
        const style = NOTICE_STYLES[notice.level] ?? NOTICE_STYLES.info;
        return (
          <div
            key={notice.id}
            data-testid={`hub-notice-${notice.id}`}
            className={`flex items-center justify-between gap-3 border-b px-4 py-1.5 text-xs last:border-b-0 ${style.wrapper}`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <NoticeIcon level={notice.level} />
              <span className="shrink-0 font-semibold">{notice.title}</span>
              {notice.body && (
                <span className="truncate opacity-85" title={notice.body}>
                  {notice.body}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {notice.cta_url && (
                <button
                  type="button"
                  onClick={() => void openExternalUrl(notice.cta_url!)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${style.cta}`}
                >
                  <span>{notice.cta_label || t("查看详情", "Learn More")}</span>
                  <ExternalLink className="h-3 w-3" />
                </button>
              )}
              {notice.dismissible && (
                <button
                  type="button"
                  data-testid={`btn-dismiss-notice-${notice.id}`}
                  onClick={() => props.onDismiss(notice.id)}
                  title={t("关闭公告", "Dismiss notice")}
                  className="flex h-5 w-5 items-center justify-center rounded-full opacity-70 transition hover:bg-white/[0.1] hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
