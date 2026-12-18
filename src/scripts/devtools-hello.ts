/**
 * Easter egg for the browser console, in the language of the page. The
 * greeting is printed once per visit, and again in the new language when the
 * visitor switches; the `noam` object it points at answers in the language of
 * the page being looked at when it is called.
 */
const mono = 'font-family: monospace; font-size: 12px;';
const say = (text: string) => console.log(`%c${text}`, `${mono} color: #a1a1aa;`);

const fr = {
	hello: '[!] Tiens, un curieux dans les DevTools.',
	intro: "Tu ne trouveras pas de secrets ou de tokens qui traînent ici, mais le réflexe d'ouvrir la console fait plaisir à voir. Bonne visite !",
	next: 'Pour la suite : ',
	help: ['noam.contact()   comment me joindre', "noam.stack()     ce que j'utilise", 'noam.source()    le code de ce site', 'noam.hunt()      trois flags sont cachés sur le site'],
	contact: 'contact@noamroger.fr - alternance, rentrée 2027.',
	stack: { Backend: 'Node.js, TypeScript, C', DevOps: 'Docker, Linux, CI/CD', Réseau: 'VLAN, pare-feu, VPN mesh', 'En apprentissage': 'Kubernetes', 'Ce site': 'Astro, Cloudflare Workers' } as Record<string, string>,
	hunt: "Le point de départ est dans /humans.txt. Les flags se valident dans le terminal de la page d'accueil : unlock flag{...}",
};

const en: typeof fr = {
	hello: '[!] Well, someone curious in the DevTools.',
	intro: 'You will not find secrets or stray tokens here, but the reflex of opening the console is nice to see. Enjoy the visit!',
	next: 'What next: ',
	help: ['noam.contact()   how to reach me', 'noam.stack()     what I use', 'noam.source()    the code of this site', 'noam.hunt()      three flags are hidden on the site'],
	contact: 'contact@noamroger.dev - work-study, September 2027.',
	stack: { Backend: 'Node.js, TypeScript, C', DevOps: 'Docker, Linux, CI/CD', Networking: 'VLAN, firewall, mesh VPN', Learning: 'Kubernetes', 'This site': 'Astro, Cloudflare Workers' },
	hunt: 'It starts in /humans.txt. Flags are checked in the home page terminal: unlock flag{...}',
};

/** The dictionary of the page on screen right now. */
const t = () => (document.documentElement.lang === 'en' ? en : fr);

const greet = () => {
	console.log(`%c${t().hello}`, 'color: #22c55e; font-family: monospace; font-size: 14px; font-weight: bold;');
	say(t().intro);
	console.log(`%c${t().next}%cnoam.help()`, `${mono} color: #a1a1aa;`, `${mono} color: #22c55e; font-weight: bold;`);
};

// Once per visit, and once more whenever the visitor switches language:
// navigating between pages of the same language stays silent.
let greeted = '';
const greetOnce = () => {
	const lang = document.documentElement.lang;
	if (lang === greeted) return;
	// A switch of language without a reload: drop the greeting written in the
	// other language rather than leaving two. (A console set to keep its logs
	// ignores the clear, and simply shows both.)
	if (greeted) console.clear();
	greeted = lang;
	greet();
};
greetOnce();
document.addEventListener('astro:page-load', greetOnce);

const noam = {
	help() {
		say(t().help.join('\n'));
	},
	contact() {
		say(t().contact);
		return t().contact.split(' ')[0];
	},
	stack() {
		console.table(t().stack);
	},
	source() {
		say('https://github.com/noamroger/portfolio');
		return 'https://github.com/noamroger/portfolio';
	},
	hunt() {
		say(t().hunt);
	},
};

Object.defineProperty(window, 'noam', { value: Object.freeze(noam), configurable: true });
