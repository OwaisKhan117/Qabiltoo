import { domAnimation } from "framer-motion";

/**
 * Framer Motion feature bundle for LazyMotion.
 *
 * Loaded ASYNCHRONOUSLY by <LazyMotion features={loadFeatures}> in
 * qabiltoo-app.tsx: the animation runtime leaves the critical boot path
 * entirely (parsed + evaluated on idle after first paint). Any animation
 * triggered before the bundle arrives is queued by framer-motion and
 * plays the moment features land — behavior is identical on real
 * connections where the small chunk arrives within a few frames.
 *
 * domAnimation covers every feature the landing uses: whileInView
 * reveals, AnimatePresence transitions, hover/opacity/scale springs.
 */
export default domAnimation;
