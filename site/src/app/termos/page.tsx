import type { Metadata } from 'next';
import { LegalDocumentView } from '@/components/legal/legal-document-view';
import { TERMS_OF_SERVICE } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Termos de Uso | LyftTrack',
  description: 'Termos de Uso da aplicação e website LyftTrack.',
};

export default function TermsPage() {
  return <LegalDocumentView document={TERMS_OF_SERVICE} />;
}
