import React from 'react';
import { serializeJsonLd } from '@/lib/json-ld';

type SchemaType = 'Organization' | 'LocalBusiness' | 'Article' | 'FAQPage' | 'Service';

interface SchemaRendererProps {
  type: SchemaType;
  data: Record<string, unknown>;
}

export default function SchemaRenderer({ type, data }: SchemaRendererProps) {
  let schema: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": type,
    ...data,
  };

  // Pre-fill defaults based on type
  if (type === 'Article') {
    schema = {
      ...schema,
      publisher: {
        "@type": "Organization",
        name: "TBJ Growth",
        // logo: { "@type": "ImageObject", url: "..." }
      }
    };
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }}
    />
  );
}
