// Keeps the canvas pixel buffer matched to its on-screen size.
// CSS sets the display size; canvas.width/height is the real buffer.
// We scale the buffer by devicePixelRatio so lines stay sharp on retina screens.

export function setupCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    function resize() {
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(window.innerWidth * dpr);
        canvas.height = Math.round(window.innerHeight * dpr);
    }

    window.addEventListener('resize', resize);
    resize();
    const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
    if (!ctx) {
        throw new Error("Canvas rendering is not support ed by browser")
    }
    return ctx
}
