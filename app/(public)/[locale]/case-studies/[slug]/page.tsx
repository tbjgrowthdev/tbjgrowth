import { cache } from "react";
import prisma from "@/lib/prisma";
import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Building2, Briefcase, TrendingUp, Globe, ArrowUpRight } from "lucide-react";
import { isValidImageSrc } from "@/lib/utils";
import { cloudinaryUrl } from "@/lib/cloudinary-url";
import ShareButton from "@/components/Blog/ShareButton";
import JsonLd, { StoredJsonLd } from "@/components/JsonLd";
import { parseStoredSchema } from "@/lib/json-ld";
import { breadcrumbSchema } from "@/lib/schema";
import { buildAutoSchema } from "@/lib/schema-engine";
import { resolveSocialMeta, buildRobotsMeta } from "@/lib/seo-meta";
import { getSiteSettings } from "@/app/(admin)/actions/settings";
import { resolveRouteLocale, withLocalePrefix } from "@/lib/i18n";
import { resolveLocalizedContent, findContentIdBySlugInLocale, buildHreflangAlternates } from "@/lib/translation";
import { sanitizeRichText } from "@/lib/sanitize";
import { loadRenderedBlocks } from "@/lib/blocks/load";
import { parseStoredBlocks } from "@/lib/blocks/schema";
import { blocksToExcerpt } from "@/lib/blocks/text";
import BlockRenderer from "@/components/Blocks/BlockRenderer";

const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://tbjgrowthtech.com";

export const revalidate = 3600;

// Empty on purpose: see app/(public)/[locale]/layout.tsx. Required here too
// because this route has its own dynamic segment.
export function generateStaticParams() {
  return [];
}

// generateMetadata and the page component both need this record for the same
// request — cache() + one shared query shape means a single DB round trip.
const getCaseStudyBySlug = cache((slug: string) =>
  prisma.caseStudy.findUnique({ where: { slug }, include: { author: true } })
);
const getCaseStudyById = cache((id: string) =>
  prisma.caseStudy.findUnique({ where: { id }, include: { author: true } })
);

// See the matching comment in blog/[slug]/page.tsx — the URL slug may be a
// translated one (bn-BD/ar-AE can set their own); fall back to the base
// English slug for en-BD/en-AE and any not-yet-localized-slug translation.
async function getCaseStudyForRoute(slug: string, localeCode: string) {
  const translatedId = await findContentIdBySlugInLocale("CASE_STUDY", localeCode, slug);
  const study = translatedId ? await getCaseStudyById(translatedId) : await getCaseStudyBySlug(slug);
  if (!study) return null;
  return resolveLocalizedContent("CASE_STUDY", study, localeCode);
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string; locale: string }> }) {
  const { slug, locale: localeParam } = await params;
  const locale = resolveRouteLocale(localeParam);
  if (!locale) return { title: "Not Found" };
  const study = await getCaseStudyForRoute(slug, locale.code);

  if (!study) {
    return { title: "Case Study Not Found" };
  }

  const { languages } = await buildHreflangAlternates("CASE_STUDY", study.id, study.slug, (s) => `/case-studies/${s}`, study.canonicalUrl);
  const canonical = study.canonicalUrl || `${baseUrl}${withLocalePrefix(locale.prefix, `/case-studies/${study.slug}`)}`;
  const settings = await getSiteSettings();

  const social = resolveSocialMeta({
    baseTitle: `${study.title} | TBJ Growth`,
    // No excerpt on a block-layout case study: fall back to the first prose block (render-time only, never stored).
    baseDescription: study.excerpt || blocksToExcerpt(parseStoredBlocks(study.blocks)) || undefined,
    metaTitle: study.metaTitle,
    metaDescription: study.metaDescription,
    ogTitle: study.ogTitle,
    ogDescription: study.ogDescription,
    ogImage: study.ogImage,
    twitterTitle: study.twitterTitle,
    twitterDescription: study.twitterDescription,
    twitterImage: study.twitterImage,
    twitterCard: study.twitterCard,
    fallbackImage: study.featuredImage,
    siteDefaultImage: settings?.defaultOgImage,
  });

  return {
    title: social.title,
    description: social.description,
    alternates: { canonical, languages },
    robots: buildRobotsMeta(study.isIndexable, study.allowFollow, study.maxSnippet, study.maxImagePreview as "none" | "standard" | "large", study.maxVideoPreview),
    openGraph: social.openGraph,
    twitter: social.twitter,
  };
}

export default async function CaseStudyPage({ params }: { params: Promise<{ slug: string; locale: string }> }) {
  const { slug, locale: localeParam } = await params;
  const locale = resolveRouteLocale(localeParam);
  if (!locale) notFound();
  const study = await getCaseStudyForRoute(slug, locale.code);

  const isVisible =
    study &&
    (study.status === "PUBLISHED" ||
      (study.status === "SCHEDULED" && study.publishedAt && study.publishedAt <= new Date()));

  if (!study || !isVisible) {
    notFound();
  }

  // Block layout. A case study with no (valid) blocks keeps the classic template below, untouched.
  const blocks = await loadRenderedBlocks(study.blocks);

  const breadcrumb = breadcrumbSchema([
    { name: "Home", path: "/" },
    { name: "Case Studies", path: withLocalePrefix(locale.prefix, "/case-studies") },
    { name: study.title, path: withLocalePrefix(locale.prefix, `/case-studies/${study.slug}`) },
  ]);

  const customSchema = parseStoredSchema(study.schemaJson);
  return (
    <main className="min-h-screen bg-background pt-24 pb-20">
      {customSchema ? (
        <StoredJsonLd schema={customSchema} />
      ) : (
        <JsonLd
          schema={buildAutoSchema({
            contentType: "CASE_STUDY",
            id: study.id,
            title: study.title,
            slug: study.slug,
            excerpt: study.excerpt,
            featuredImage: study.featuredImage,
            authorName: study.author?.name,
            createdAt: study.publishedAt || study.createdAt,
            updatedAt: study.updatedAt,
          })}
        />
      )}
      <JsonLd schema={breadcrumb} />

      <article className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <Link
          href={withLocalePrefix(locale.prefix, "/case-studies")}
          className="inline-flex items-center gap-2 text-sm font-medium text-muted hover:text-brand-orange-deep dark:hover:text-brand-orange-light transition-colors mb-8"
        >
          <ArrowLeft size={16} />
          Back to Case Studies
        </Link>

        <header className="mb-10 text-center md:text-left">
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 mb-6">
            <span className="px-3 py-1 rounded-full bg-cream dark:bg-brand-orange-deep/30 text-brand-orange-deep dark:text-brand-orange-light text-sm font-semibold">
              {study.serviceType}
            </span>
            <span className="px-3 py-1 rounded-full bg-background text-muted text-sm font-semibold">
              {study.industry}
            </span>
          </div>

          <h1 className="text-3xl md:text-5xl lg:text-6xl font-bold text-foreground leading-tight mb-6">
            {study.title}
          </h1>

          {study.excerpt && (
            <p className="text-lg md:text-xl text-muted leading-relaxed mb-8">
              {study.excerpt}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-6 gap-y-3 text-sm text-muted border-y border-border py-5">
            <div className="flex items-center gap-2">
              <Building2 size={16} className="text-brand-orange" />
              <span className="font-medium text-foreground">{study.clientName}</span>
            </div>
            {study.results && (
              <div className="flex items-center gap-2">
                <TrendingUp size={16} className="text-brand-orange" />
                <span>{study.results}</span>
              </div>
            )}
            {study.websiteUrl && (
              <a
                href={study.websiteUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-tint text-brand-orange-deep dark:text-brand-orange-light text-sm font-semibold hover:bg-brand-orange/20 transition-colors"
              >
                <Globe size={15} />
                Visit Website
                <ArrowUpRight size={14} />
              </a>
            )}
            <div className="md:ml-auto">
              <ShareButton title={study.title} />
            </div>
          </div>
        </header>

        {isValidImageSrc(study.featuredImage) && (
          <div className={`relative w-full aspect-[21/9] rounded-3xl overflow-hidden ${blocks.length > 0 ? "mb-6 md:mb-8" : "mb-12"} shadow-2xl`}>
            <Image
              src={cloudinaryUrl(study.featuredImage)}
              alt={study.featuredImageAlt || study.title}
              fill
              sizes="(min-width: 896px) 832px, 100vw"
              className="object-cover"
              priority
            />
          </div>
        )}

        {blocks.length === 0 && (
          <div className="max-w-3xl mx-auto lg:mx-0 prose prose-lg dark:prose-invert prose-headings:font-bold prose-a:text-brand-orange-deep dark:prose-a:text-brand-orange-light hover:prose-a:text-brand-orange prose-pre:overflow-x-auto prose-img:rounded-2xl">
            <div dangerouslySetInnerHTML={{ __html: sanitizeRichText(study.content) }} />
          </div>
        )}

        {study.imageGallery && study.imageGallery.length > 0 && (
          <div className="mt-16">
            <h2 className="text-2xl font-bold text-foreground mb-6 flex items-center gap-2">
              <Briefcase size={22} className="text-brand-orange" />
              Project Gallery
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {study.imageGallery.filter(isValidImageSrc).map((url: string, i: number) => (
                <div key={url} className="relative aspect-video rounded-xl overflow-hidden border border-border">
                  <Image src={cloudinaryUrl(url)} alt={`${study.title} gallery image ${i + 1}`} fill sizes="(min-width: 1024px) 270px, (min-width: 640px) 50vw, 100vw" className="object-cover" />
                </div>
              ))}
            </div>
          </div>
        )}
      </article>

      {blocks.length > 0 && <BlockRenderer blocks={blocks} layout="caseStudy" source={`Case study: /case-studies/${study.slug}`} />}
    </main>
  );
}
