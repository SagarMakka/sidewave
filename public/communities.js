export const communities = {
  men: { label: 'Men', icon: 'mars', tint: '#30264a', ink: '#c9acff' },
  women: { label: 'Women', detail: 'Always free to join', icon: 'venus', tint: '#47263a', ink: '#ffadd8' },
  gay: { label: 'Gay men', icon: 'heart', tint: '#1d3b39', ink: '#89efda' },
  lesbian: { label: 'Lesbians', icon: 'spark', tint: '#493027', ink: '#ffbb9e' },
  trans: { label: 'Trans women', icon: 'flower', tint: '#352b48', ink: '#d5bcff' },
};

export const pools = {
  men: ['women', 'trans'],
  women: ['men', 'women', 'gay', 'lesbian', 'trans'],
  gay: ['gay', 'women', 'lesbian', 'trans'],
  lesbian: ['lesbian', 'women', 'gay', 'trans'],
  trans: ['men', 'trans', 'women', 'gay', 'lesbian'],
};

export const preferred = {
  men: 'women',
  gay: 'gay',
  lesbian: 'lesbian',
  trans: 'women',
};

export const defaultTargets = {
  men: ['women', 'trans'],
  women: ['men', 'women', 'trans'],
  gay: ['gay'],
  lesbian: ['lesbian'],
  trans: ['men', 'trans', 'women'],
};

export const hasCommunity = (value) => typeof value === 'string' && Object.hasOwn(communities, value);
