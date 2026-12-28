/** The product mark: a letter A that is also a bookmark and a page with a folded corner. */
export function ArtifactMark({className}: {readonly className?: string}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="currentColor"
      viewBox="0 0 24 24"
    >
      <path d="M12 1.5a9 9 0 0 0-9 9v11a1 1 0 0 0 1 1h3.7a1 1 0 0 0 .8-.4l3.5-4.9v-3.7H9.8a.8.8 0 0 1-.8-.8V10a3 3 0 0 1 3-3Z" />
      <path
        className="as-mark__leaf"
        d="M12 1.5h2.4a1 1 0 0 1 .7.3l5.6 5.6a1 1 0 0 1 .3.7v13.4a1 1 0 0 1-1 1h-3.7a1 1 0 0 1-.8-.4L12 17.2v-3.7h2.2a.8.8 0 0 0 .8-.8V10a3 3 0 0 0-3-3Z"
        opacity="0.72"
      />
    </svg>
  );
}
