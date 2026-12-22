import React from 'react';
import { Compositions } from './Compositions';
import { shots } from './registry.gen';

// Every shot file exports `compositionConfig` + a default component. gen-registry.mjs
// discovers them into registry.gen; Compositions maps each to a <Composition>.
export const RemotionRoot: React.FC = () => {
  return <Compositions shots={shots} />;
};
