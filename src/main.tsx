import {initAshtaChamma} from './game';

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAshtaChamma, {once: true});
} else {
  initAshtaChamma();
}
