// packages/appos-host/src/next/routes.ts
function compile(pathname) {
	const names = [];
	let source = "";
	for (const seg of pathname.split("/").filter(Boolean)) {
		const optional = /^\[\[\.\.\.(.+)\]\]$/.exec(seg);
		const many = /^\[\.\.\.(.+)\]$/.exec(seg);
		const one = /^\[(.+)\]$/.exec(seg);
		if (optional) {
			names.push({
				name: optional[1],
				many: true
			});
			source += "(?:/(.*))?";
		} else if (many) {
			names.push({
				name: many[1],
				many: true
			});
			source += "/(.+)";
		} else if (one) {
			names.push({
				name: one[1],
				many: false
			});
			source += "/([^/]+)";
		} else source += "/" + seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	}
	const re = new RegExp(`^${source || "/"}/?$`);
	return (path) => {
		const m = re.exec(path);
		if (!m) return void 0;
		const params = {};
		names.forEach(({ name, many }, i) => {
			const v = m[i + 1];
			if (v === void 0) return;
			params[name] = many ? v.split("/").map(decodeURIComponent) : decodeURIComponent(v);
		});
		return params;
	};
}
export { compile as t };
