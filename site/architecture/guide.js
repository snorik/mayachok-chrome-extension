if (window.mermaid) {
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    themeVariables: {
      fontFamily: 'system-ui, sans-serif',
      primaryColor: '#faf8f1',
      primaryTextColor: '#172e31',
      primaryBorderColor: '#246b6c',
      lineColor: '#246b6c',
      edgeLabelBackground: '#e3ebe5',
    },
    flowchart: { htmlLabels: false, curve: 'linear', rankSpacing: 36, nodeSpacing: 24 },
  });

  document.querySelectorAll('figure').forEach(async (figure, index) => {
    const { svg } = await mermaid.render(`diagram-${index}`, figure.textContent.trim());
    figure.innerHTML = svg;
    figure.hidden = false;
  });
}
