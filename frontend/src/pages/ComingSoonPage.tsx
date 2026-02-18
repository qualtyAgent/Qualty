import React from "react";

export const ComingSoonPage: React.FC = () => {
  const [showLogo, setShowLogo] = React.useState(true);

  return (
    <section className="coming-soon-shell">
      <div className="coming-soon-particles coming-soon-particles-primary" aria-hidden />
      <div className="coming-soon-particles coming-soon-particles-secondary" aria-hidden />

      <div className="coming-soon-content">
        {showLogo ? (
          <img
            src="/logo.png"
            alt="Qualty logo"
            loading="eager"
            className="coming-soon-logo"
            onError={() => setShowLogo(false)}
          />
        ) : (
          <div role="img" aria-label="Qualty logo fallback" className="coming-soon-logo-fallback">
            Q
          </div>
        )}

        <h1 className="coming-soon-title">Coming soon</h1>
      </div>
    </section>
  );
};
