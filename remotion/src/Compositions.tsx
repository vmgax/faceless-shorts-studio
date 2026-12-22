import React from 'react';
import { Composition } from 'remotion';

// Maps each shot (default component + its `compositionConfig`) to a <Composition>.
// Used by Root.tsx (every shot, from registry.gen) and by the one-shot bundle entries that
// scripts/shots-lib.mjs writes for frames.mjs / render-all.mjs.
export const Compositions: React.FC<{ shots: { Comp: React.FC; config: any }[] }> = ({ shots }) => {
  return (
    <>
      {shots.map(({ Comp, config }) => (
        <Composition
          key={config.id}
          id={config.id}
          component={Comp as React.FC}
          durationInFrames={Math.max(1, Math.round(config.durationInSeconds * config.fps))}
          fps={config.fps}
          width={config.width}
          height={config.height}
        />
      ))}
    </>
  );
};
