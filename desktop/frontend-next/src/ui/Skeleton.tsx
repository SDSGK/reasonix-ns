import "../styles/skeleton.css";

export function ConversationSkeleton() {
  return (
    <div className="rx-skeleton rx-skeleton-chat" role="status" aria-busy="true" aria-label="Loading conversation">
      <div className="rx-skel-row right"><span className="rx-skel-bar" style={{ width: "42%" }} /></div>
      <div className="rx-skel-row"><span className="rx-skel-avatar" /><div className="rx-skel-lines"><span className="rx-skel-bar" style={{ width: "64%" }} /><span className="rx-skel-bar" style={{ width: "88%" }} /><span className="rx-skel-bar" style={{ width: "52%" }} /></div></div>
      <div className="rx-skel-row right"><span className="rx-skel-bar" style={{ width: "34%" }} /></div>
      <div className="rx-skel-row"><span className="rx-skel-avatar" /><div className="rx-skel-lines"><span className="rx-skel-bar" style={{ width: "76%" }} /><span className="rx-skel-bar" style={{ width: "46%" }} /></div></div>
    </div>
  );
}

export function TreeSkeleton() {
  return (
    <div className="rx-skeleton rx-skeleton-tree" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <div className="rx-skel-tree-row" key={i}>
          <span className="rx-skel-dot" />
          <div className="rx-skel-lines"><span className="rx-skel-bar" style={{ width: `${58 + (i % 3) * 12}%` }} /><span className="rx-skel-bar short" /></div>
        </div>
      ))}
    </div>
  );
}
