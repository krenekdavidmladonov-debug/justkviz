import { videoFor, type ChapterId } from '../routes/admin/guides/guideContent';

export function GuideLink({ chapter, topic }: { chapter: ChapterId; topic: string }) {
  return <a className="secondary-link" href={`/admin/navody#${videoFor(chapter).id}`} target="_blank" rel="noopener noreferrer"
    aria-label={`? Návod – ${topic} (nová karta)`}>? Návod</a>;
}
