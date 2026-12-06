import type { MappieProject } from "@mappie/schema";

export interface WikimediaPhotoResult {
  pageId: number;
  title: string;
  imageUrl: string;
  thumbUrl: string;
  width: number;
  height: number;
  author: string;
  license: string;
  description: string;
  sourceUrl: string;
}

export const CURATED_HISTORICAL_PHOTOS: WikimediaPhotoResult[] = [
  {
    pageId: 1001,
    title: "武昌起义十八星旗与湖北军政府旧址（1911）",
    imageUrl: "/examples/xinhai-imported/media/S12-P01.jpg",
    thumbUrl: "/examples/xinhai-imported/media/S12-P01.jpg",
    width: 1200,
    height: 850,
    author: "Wikimedia Commons Archive",
    license: "Public domain",
    description: "1911年10月武昌起义后湖北军政府旧址历史照片",
    sourceUrl: "https://commons.wikimedia.org/wiki/Category:Xinhai_Revolution",
  },
  {
    pageId: 1002,
    title: "清帝退位诏书原件（1912年2月12日）",
    imageUrl: "/examples/xinhai-imported/media/S36-P01.jpg",
    thumbUrl: "/examples/xinhai-imported/media/S36-P01.jpg",
    width: 1200,
    height: 850,
    author: "National Museum of China / Wikimedia Commons",
    license: "Public domain",
    description: "隆裕太后代宣统帝颁布的清帝逊位诏书原件影印",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Imperial_Edict_of_the_Abdication_of_the_Qing_Emperor.jpg",
  },
  {
    pageId: 1003,
    title: "孙中山就任中华民国临时大总统（1912）",
    imageUrl: "/examples/xinhai-imported/media/S29-P01.jpg",
    thumbUrl: "/examples/xinhai-imported/media/S29-P01.jpg",
    width: 1200,
    height: 850,
    author: "Wikimedia Commons Archive",
    license: "Public domain",
    description: "1912年1月1日南京临时政府成立历史影像",
    sourceUrl: "https://commons.wikimedia.org/wiki/Category:Sun_Yat-sen",
  },
  {
    pageId: 1004,
    title: "阳夏保卫战与汉口前线（1911）",
    imageUrl: "/examples/xinhai-imported/media/S21-P01.jpg",
    thumbUrl: "/examples/xinhai-imported/media/S21-P01.jpg",
    width: 1200,
    height: 850,
    author: "Wikimedia Commons Archive",
    license: "Public domain",
    description: "1911年秋汉口、汉阳前线历史摄影资料",
    sourceUrl: "https://commons.wikimedia.org/wiki/Category:Battle_of_Yangxia",
  },
  {
    pageId: 1005,
    title: "晚清皇族内阁与保路运动（1911）",
    imageUrl: "/examples/xinhai-imported/media/S03-P01.jpg",
    thumbUrl: "/examples/xinhai-imported/media/S03-P01.jpg",
    width: 1200,
    height: 850,
    author: "Wikimedia Commons Archive",
    license: "Public domain",
    description: "1911年清末政治局势与历史档案照片",
    sourceUrl: "https://commons.wikimedia.org/wiki/Category:Qing_dynasty_in_1911",
  },
];

function stripHtml(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function isPermissiveLicense(license: string): boolean {
  const l = license.toLowerCase();
  return (
    l.includes("public domain") ||
    l.includes("pd") ||
    l.includes("cc0") ||
    l.includes("cc-by") ||
    l.includes("cc by")
  );
}

export function parseWikimediaSearchResponse(json: unknown): WikimediaPhotoResult[] {
  if (!json || typeof json !== "object") return [];
  const query = (json as { query?: { pages?: Record<string, unknown> } }).query;
  if (!query?.pages) return [];

  const results: WikimediaPhotoResult[] = [];
  for (const pageRaw of Object.values(query.pages)) {
    const page = pageRaw as {
      pageid?: number;
      title?: string;
      imageinfo?: Array<{
        url?: string;
        thumburl?: string;
        descriptionurl?: string;
        width?: number;
        height?: number;
        extmetadata?: Record<string, { value?: string }>;
      }>;
    };
    const info = page.imageinfo?.[0];
    if (!info?.url) continue;
    const lowerUrl = info.url.toLowerCase();
    if (!lowerUrl.endsWith(".jpg") && !lowerUrl.endsWith(".jpeg") && !lowerUrl.endsWith(".png")) {
      continue;
    }

    const meta = info.extmetadata ?? {};
    const license = stripHtml(meta.LicenseShortName?.value) || "Public domain";
    if (!isPermissiveLicense(license)) continue;

    const cleanTitle = (page.title ?? "Historical Photo")
      .replace(/^File:/i, "")
      .replace(/\.[a-z0-9]+$/i, "");
    const author = stripHtml(meta.Artist?.value) || "Unknown / Archive";
    const description = stripHtml(meta.ImageDescription?.value) || cleanTitle;

    results.push({
      pageId: page.pageid ?? results.length + 1,
      title: cleanTitle,
      imageUrl: info.url,
      thumbUrl: info.thumburl || info.url,
      width: info.width ?? 1200,
      height: info.height ?? 800,
      author,
      license,
      description,
      sourceUrl: info.descriptionurl || info.url,
    });
  }
  return results;
}

export async function searchWikimediaPhotos(
  query: string,
  limit = 12,
): Promise<{ items: WikimediaPhotoResult[]; source: "live" | "fallback"; note?: string }> {
  const q = query.trim();
  const filterCurated = () => {
    if (!q) return CURATED_HISTORICAL_PHOTOS;
    const ql = q.toLowerCase();
    const matched = CURATED_HISTORICAL_PHOTOS.filter(
      (p) =>
        p.title.toLowerCase().includes(ql) ||
        p.description.toLowerCase().includes(ql),
    );
    return matched.length > 0 ? matched : CURATED_HISTORICAL_PHOTOS;
  };

  if (!q) {
    return {
      items: CURATED_HISTORICAL_PHOTOS,
      source: "fallback",
      note: "已展示精选公有领域历史档案，输入中英文关键词可在线检索 Wikimedia Commons",
    };
  }

  try {
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      origin: "*",
      generator: "search",
      gsrnamespace: "6",
      gsrlimit: String(limit),
      gsrsearch: `${q} filetype:bitmap`,
      prop: "imageinfo",
      iiprop: "url|size|extmetadata",
      iiurlwidth: "640",
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const items = parseWikimediaSearchResponse(data);
    if (items.length > 0) {
      return { items, source: "live" };
    }
    return {
      items: filterCurated(),
      source: "fallback",
      note: `在线未命中“${q}”的公有领域位图，已显示本地精选历史档案`,
    };
  } catch {
    return {
      items: filterCurated(),
      source: "fallback",
      note: "当前网络不可达 Wikimedia Commons，已自动切换至离线精选公有领域图库",
    };
  }
}

export function attachPhotoAsScenePip(
  project: MappieProject,
  sceneId: string,
  photo: WikimediaPhotoResult,
  position: "top-right" | "bottom-right" | "top-left" = "bottom-right",
): MappieProject {
  const mediaId = `wm-${photo.pageId}`;
  const existingMedia = project.media.some((m) => m.id === mediaId);
  const nextMedia = existingMedia
    ? project.media
    : [
        ...project.media,
        {
          id: mediaId,
          file: photo.imageUrl,
          caption: photo.title,
          license: photo.license,
          sourceUrl: photo.sourceUrl,
        },
      ];

  const nextScenes = project.scenes.map((sc) => {
    if (sc.id !== sceneId) return sc;
    return {
      ...sc,
      pip: [
        ...sc.pip.filter((p) => p.mediaId !== mediaId),
        {
          mediaId,
          from: { pct: 0.15 },
          to: { pct: 0.85 },
          position,
        },
      ],
    };
  });

  return {
    ...project,
    media: nextMedia,
    scenes: nextScenes,
  };
}
