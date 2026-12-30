// 小球内置背景配色：同一套预设同时供设置页与球体渲染使用。
(function (root) {
  const COLORS = [
    {
      id: 'pearl',
      label: '珍珠',
      swatch: 'linear-gradient(135deg, #ffffff 0%, #efedf8 56%, #cfc9e4 100%)',
      light: {
        top: '#ffffff',
        mid: '#efedf8',
        bottom: '#cfc9e4',
        rim: 'rgba(255,255,255,.65)',
        ring: 'rgba(255,255,255,.22)',
        shade: 'rgba(80,70,130,.18)',
        base: '#efedf8',
      },
      dark: {
        top: '#4b5275',
        mid: '#2b3150',
        bottom: '#151a2c',
        rim: 'rgba(255,255,255,.32)',
        ring: 'rgba(255,255,255,.12)',
        shade: 'rgba(0,0,0,.35)',
        base: '#2b3150',
      },
    },
    {
      id: 'sky',
      label: '晴空',
      swatch: 'linear-gradient(135deg, #ffffff 0%, #e6f3ff 56%, #bcd8ee 100%)',
      light: {
        top: '#ffffff',
        mid: '#e6f3ff',
        bottom: '#bcd8ee',
        rim: 'rgba(255,255,255,.7)',
        ring: 'rgba(255,255,255,.25)',
        shade: 'rgba(55,95,130,.18)',
        base: '#e6f3ff',
      },
      dark: {
        top: '#405a76',
        mid: '#27394d',
        bottom: '#101c2b',
        rim: 'rgba(255,255,255,.34)',
        ring: 'rgba(255,255,255,.13)',
        shade: 'rgba(0,0,0,.38)',
        base: '#27394d',
      },
    },
    {
      id: 'mint',
      label: '薄荷',
      swatch: 'linear-gradient(135deg, #ffffff 0%, #e4f7ee 56%, #bde3d2 100%)',
      light: {
        top: '#ffffff',
        mid: '#e4f7ee',
        bottom: '#bde3d2',
        rim: 'rgba(255,255,255,.7)',
        ring: 'rgba(255,255,255,.25)',
        shade: 'rgba(50,105,85,.17)',
        base: '#e4f7ee',
      },
      dark: {
        top: '#33574b',
        mid: '#1e3a31',
        bottom: '#0d201a',
        rim: 'rgba(255,255,255,.33)',
        ring: 'rgba(255,255,255,.12)',
        shade: 'rgba(0,0,0,.38)',
        base: '#1e3a31',
      },
    },
    {
      id: 'lilac',
      label: '丁香',
      swatch: 'linear-gradient(135deg, #ffffff 0%, #efe8ff 56%, #d2c3ee 100%)',
      light: {
        top: '#ffffff',
        mid: '#efe8ff',
        bottom: '#d2c3ee',
        rim: 'rgba(255,255,255,.7)',
        ring: 'rgba(255,255,255,.24)',
        shade: 'rgba(88,65,125,.18)',
        base: '#efe8ff',
      },
      dark: {
        top: '#4f3f68',
        mid: '#33284a',
        bottom: '#171122',
        rim: 'rgba(255,255,255,.33)',
        ring: 'rgba(255,255,255,.12)',
        shade: 'rgba(0,0,0,.38)',
        base: '#33284a',
      },
    },
    {
      id: 'peach',
      label: '蜜桃',
      swatch: 'linear-gradient(135deg, #ffffff 0%, #ffeadf 56%, #f2c9b8 100%)',
      light: {
        top: '#ffffff',
        mid: '#ffeadf',
        bottom: '#f2c9b8',
        rim: 'rgba(255,255,255,.7)',
        ring: 'rgba(255,255,255,.24)',
        shade: 'rgba(125,80,60,.17)',
        base: '#ffeadf',
      },
      dark: {
        top: '#5f4339',
        mid: '#402c25',
        bottom: '#211510',
        rim: 'rgba(255,255,255,.33)',
        ring: 'rgba(255,255,255,.12)',
        shade: 'rgba(0,0,0,.38)',
        base: '#402c25',
      },
    },
    {
      id: 'rose',
      label: '玫瑰',
      swatch: 'linear-gradient(135deg, #ffffff 0%, #ffe5ed 56%, #f1c2d1 100%)',
      light: {
        top: '#ffffff',
        mid: '#ffe5ed',
        bottom: '#f1c2d1',
        rim: 'rgba(255,255,255,.7)',
        ring: 'rgba(255,255,255,.24)',
        shade: 'rgba(125,65,85,.17)',
        base: '#ffe5ed',
      },
      dark: {
        top: '#5b3341',
        mid: '#3c202b',
        bottom: '#210f16',
        rim: 'rgba(255,255,255,.33)',
        ring: 'rgba(255,255,255,.12)',
        shade: 'rgba(0,0,0,.38)',
        base: '#3c202b',
      },
    },
    {
      id: 'graphite',
      label: '雾灰',
      swatch: 'linear-gradient(135deg, #f8f9fb 0%, #e2e5eb 56%, #bfc5d1 100%)',
      light: {
        top: '#f8f9fb',
        mid: '#e2e5eb',
        bottom: '#bfc5d1',
        rim: 'rgba(255,255,255,.68)',
        ring: 'rgba(255,255,255,.2)',
        shade: 'rgba(55,65,85,.17)',
        base: '#e2e5eb',
      },
      dark: {
        top: '#3d414a',
        mid: '#282c34',
        bottom: '#12151a',
        rim: 'rgba(255,255,255,.3)',
        ring: 'rgba(255,255,255,.11)',
        shade: 'rgba(0,0,0,.4)',
        base: '#282c34',
      },
    },
    {
      id: 'white',
      label: '纯白',
      swatch: 'linear-gradient(135deg, #ffffff 0%, #ffffff 60%, #f3f5f8 100%)',
      light: {
        top: '#ffffff',
        mid: '#ffffff',
        bottom: '#ffffff',
        rim: 'rgba(255,255,255,.92)',
        ring: 'rgba(255,255,255,.4)',
        shade: 'rgba(50,60,80,.08)',
        base: '#ffffff',
      },
      dark: {
        top: '#ffffff',
        mid: '#ffffff',
        bottom: '#ffffff',
        rim: 'rgba(255,255,255,.92)',
        ring: 'rgba(255,255,255,.4)',
        shade: 'rgba(50,60,80,.08)',
        base: '#ffffff',
      },
    },
    {
      id: 'black',
      label: '纯黑',
      swatch: 'linear-gradient(135deg, #151515 0%, #000000 62%, #000000 100%)',
      light: {
        top: '#000000',
        mid: '#000000',
        bottom: '#000000',
        rim: 'rgba(255,255,255,.18)',
        ring: 'rgba(255,255,255,.08)',
        shade: 'rgba(0,0,0,.5)',
        base: '#000000',
      },
      dark: {
        top: '#000000',
        mid: '#000000',
        bottom: '#000000',
        rim: 'rgba(255,255,255,.18)',
        ring: 'rgba(255,255,255,.08)',
        shade: 'rgba(0,0,0,.5)',
        base: '#000000',
      },
    },
  ];

  // 材质独立于原有配色。透明渐变只用于绘制，base 用于眼睛及文字的对比度计算。
  const MATERIALS = {
    milk: {
      top: '#fffefa', mid: '#fffdf6', bottom: '#f2eee5', base: '#fffdf6',
      rim: '#fffefaeb', ring: '#ffffff55', shade: '#a5916310',
    },
    ash: {
      top: '#f6f8fa', mid: '#e2e7ed', bottom: '#c1cad6', base: '#e2e7ed',
      rim: '#ffffffb0', ring: '#ffffff42', shade: '#49596f18',
    },
    glass: {
      top: '#faffffff', mid: '#d9ebffba', bottom: '#c2baffda', base: '#dbe7ff',
      rim: '#fffffff0', ring: '#ffffff99', shade: '#91cdf472',
      shine: [
        { offset: '0%', color: '#ffffffda' },
        { offset: '38%', color: '#ffffff1f' },
        { offset: '39%', color: '#ffffff00' },
        { offset: '79%', color: '#ffd9f461' },
        { offset: '100%', color: '#e0faffde' },
      ],
    },
    ink: {
      top: '#383e4c', mid: '#242935', bottom: '#121620', base: '#242935',
      rim: '#ffffff38', ring: '#ffffff14', shade: '#03081550',
    },
  };

  const byId = new Map(COLORS.map((color) => [color.id, color]));

  // 返回指定主题下的球体色板。
  function getPalette(id, theme, material) {
    if (Object.hasOwn(MATERIALS, material)) return MATERIALS[material];
    const color = byId.get(id) || byId.get('pearl');
    return (theme === 'dark' ? color.dark : color.light) || color.light;
  }

  root.MiBallColors = {
    list: COLORS,
    ids: COLORS.map((color) => color.id),
    get: getPalette,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
