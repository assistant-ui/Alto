import { DurableObject as e } from "cloudflare:workers";
// \0rolldown/runtime.js
var t = Object.create, n = Object.defineProperty, r = Object.getOwnPropertyDescriptor, i = Object.getOwnPropertyNames, a = Object.getPrototypeOf, o = Object.prototype.hasOwnProperty, s = (e, t) => () => (t || (e((t = { exports: {} }).exports, t, t.exports), e = null), t.exports), c = (e, t, a, s) => {
	if (t && typeof t == "object" || typeof t == "function") for (let c of i(t)) !o.call(e, c) && c !== a && (s = r(t, c), n(e, c, {
		get: s && s.get && !s.configurable ? s.get : () => t[c],
		enumerable: !s || s.enumerable
	}));
	return e;
}, l = (e, r, i) => (i = e == null ? {} : t(a(e)), c(r || !e || !e.__esModule || !o.call(e, "default") ? n(i, "default", {
	value: e,
	enumerable: !0
}) : i, e)), u = null;
function d(e, t) {
	e.currentIndex = 0, e.wipContextDeps = null, e.wipCommitCallbacks = [];
	let n = u;
	u = e;
	try {
		if (t(), e.isFirstRender = !1, e.cells.length !== e.currentIndex) throw Error(`Rendered ${e.currentIndex} hooks but expected ${e.cells.length}. Hooks must be called in the exact same order in every render.`);
	} finally {
		u = n;
	}
}
function f() {
	if (!u) throw Error("No resource fiber available");
	return u;
}
function p() {
	return u;
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/core/helpers/env.js
var m = (() => {
	try {
		return !1;
	} catch {
		return !1;
	}
})(), h = (e, t) => ({
	onError: t,
	version: 0,
	committedVersion: 0,
	dispatchUpdate: e,
	changelog: [],
	committedLog: [],
	unsettledCount: 0,
	rollbackCallbacks: []
}), g = (e) => {
	e.committedVersion = e.version;
	for (let t of e.changelog) t.logged = !1, t.settled || (t.settled = !0, e.unsettledCount--), e.committedLog.push(t);
	e.changelog.length = 0, e.unsettledCount === 0 && (e.committedLog.length = 0), e.rollbackCallbacks.length = 0;
}, _ = (e, t) => {
	let n = e.version > t;
	if (e.version = t, n) {
		for (let t = 0; t < e.rollbackCallbacks.length; t++) e.rollbackCallbacks[t]();
		if (e.rollbackCallbacks.length = 0, t <= e.committedVersion) {
			let n = [];
			for (; e.committedVersion - n.length > t;) {
				let t = e.committedLog.pop();
				if (t === void 0) {
					if (m) throw Error("tap: committed history is shorter than the replay base.");
					break;
				}
				x(t.fiber, t.cell), t.cell.workInProgress = t.prevState, n.push({
					record: t,
					prevState: t.prevState,
					eagerState: t.eagerState,
					hasEagerState: t.hasEagerState
				});
			}
			if (n.length > 0) {
				let t = e.committedVersion;
				b(e, () => {
					for (let t = n.length - 1; t >= 0; t--) {
						let r = n[t];
						r.record.prevState = r.prevState, r.record.eagerState = r.eagerState, r.record.hasEagerState = r.hasEagerState, e.committedLog.push(r.record);
					}
					e.committedVersion = t;
				});
			}
			e.committedVersion = t;
			for (let t of e.changelog) t.logged = !1;
			e.changelog.length = 0;
		} else {
			for (; e.committedVersion + e.changelog.length > t;) e.changelog.pop().logged = !1;
			for (let t = 0; t < e.changelog.length; t++) v(e.changelog[t]);
			g(e);
		}
	}
}, v = (e) => {
	x(e.fiber, e.cell), e.queued || (e.queued = !0, (e.cell.queue ??= []).push(e));
}, y = (e, t) => {
	e.wipCommitCallbacks.push(t);
}, b = (e, t) => {
	e.rollbackCallbacks.push(t);
}, x = (e, t) => {
	t.isDirty || (t.isDirty = !0, e.markDirty?.(), b(e.root, () => {
		if (t.queue !== null) {
			for (let e of t.queue) e.queued = !1;
			t.queue = null;
		}
		t.workInProgress = t.current, t.isDirty = !1;
	}));
}, S = () => {
	throw Error("Rendered more hooks than during the previous render. Hooks must be called in the exact same order in every render.");
}, ee = () => {
	throw Error("Hook order changed between renders");
}, te = (e) => ({
	type: e,
	setup: void 0,
	setupDeps: void 0,
	cleanup: void 0,
	deps: null,
	generation: 0
});
function C(e, t, n) {
	let r = f(), i = r.currentIndex++, a = r.cells[i], o = a === void 0 ? te(n) : a.type === n ? a : ee();
	if (a === void 0 && (r.isFirstRender || S(), r.cells[i] = o, n === "insertion" ? (r.insertionCells ??= []).push(o) : r.effectCells.push(o)), o.deps !== null && !!t != !!o.deps) throw Error("useEffect called with and without dependencies across re-renders");
	let s = r.isRefreshing;
	y(r, () => {
		o.setup = e, o.setupDeps = t, s && (o.deps = null), o.generation++;
	});
}
function w(e, t) {
	C(e, t, "effect");
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/react-hooks/useRef.js
function T(e) {
	let t = f(), n = t.currentIndex++, r = t.cells[n];
	if (r === void 0) {
		t.isFirstRender || S();
		let r = { current: e };
		return t.cells[n] = {
			type: "ref",
			ref: r
		}, r;
	}
	return r.type === "ref" ? r.ref : ee();
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/core/context.js
var ne = Symbol("tap.Context.defaultValue"), re = (e) => e, ie = /* @__PURE__ */ new Map(), ae = /* @__PURE__ */ new Set(), oe = () => new Map(ie), se = (e, t) => {
	let n = ie;
	ie = e;
	try {
		return t();
	} finally {
		ie = n;
	}
}, ce = (e, t) => {
	e[ne] = t;
}, le = (e) => typeof e == "object" && !!e && ne in e, ue = (e) => typeof e == "object" && !!e && "$$typeof" in e && e.$$typeof === Symbol.for("react.context"), de = (e) => {
	if (!le(e)) {
		if (ue(e)) ce(e, e._currentValue ?? e._currentValue2);
		else throw Error("A tap resource's `use()` only accepts a tap context.");
	}
}, fe = (e) => {
	de(e);
	let t = e, n = pe(t, e), r = f();
	return (r.wipContextDeps ??= /* @__PURE__ */ new Map()).set(t, n.source), n.value;
}, pe = (e, t) => ie.get(e) ?? {
	value: re(t)[ne],
	source: null
}, me = (e, t, n, r) => {
	if (!r) return n;
	let i = n;
	for (let [n, a] of r) a !== t && a !== e && (i ??= /* @__PURE__ */ new Map()).set(n, a);
	return i;
}, he = (e, t = e.wipContextDeps) => {
	let n = p();
	n && t && (n.wipContextDeps = me(n, e, n.wipContextDeps, t));
}, ge = () => ae.size > 0, _e = (e) => {
	if (!e.contextDeps || !ge()) return !1;
	for (let t of ae.keys()) if (e.contextDeps.has(t)) return !0;
	return !1;
}, ve = Symbol.for("react.memo_cache_sentinel"), ye = (e) => Array(e).fill(ve), be = (e, t) => {
	let n = e.memoCache, r = n.workInProgress;
	if (r === null) {
		let t = n.current;
		r = t === null ? [] : t.map((e) => e.slice()), n.workInProgress = r, b(e.root, () => {
			n.workInProgress = null, n.refreshedIndices = null;
		});
	}
	let i = n.index++, a = r[i];
	return n.refreshedIndices?.has(i) && !e.isRefreshing && (n.refreshedIndices.delete(i), a = n.current?.[i]?.slice() ?? ye(t), r[i] = a), a === void 0 || e.isRefreshing ? (a = ye(t), r[i] = a, e.isRefreshing && (n.refreshedIndices ??= /* @__PURE__ */ new Set()).add(i)) : m && a.length !== t && console.error(`Expected a constant size argument for each invocation of c(). The previous cache was allocated with size ${a.length} but size ${t} was requested.`), a;
}, xe = (e) => be(f(), e), Se = (e, t) => {
	if (e.length !== 0) {
		if (e.length === 1) throw e[0];
		for (let t of e) console.error(t);
		throw AggregateError(e, t);
	}
}, Ce = 50, E = {
	schedulers: /* @__PURE__ */ new Set(),
	tasks: [],
	notifies: [],
	isScheduled: !1
}, D = null, we, Te = class {
	_isDirty = !1;
	_task;
	onError;
	constructor(e, t) {
		this._task = e, this.onError = t;
	}
	get isDirty() {
		return this._isDirty;
	}
	markDirty() {
		if (D && (D.get(this) ?? 0) >= Ce) throw Error("Maximum update depth exceeded. This can happen when a resource repeatedly calls setState inside useEffect.");
		this._isDirty = !0, E.schedulers.add(this), ke();
	}
	runTask() {
		D?.set(this, (D.get(this) ?? 0) + 1), this._isDirty = !1, this._task();
	}
	settle() {
		this._isDirty = !1;
	}
}, Ee = new Te(() => {
	let e = E.tasks.splice(0), t = [];
	for (let { run: n, onError: r } of e) try {
		n();
	} catch (e) {
		if (we && r) try {
			r(e);
		} catch (e) {
			t.push(e);
		}
		else t.push(e);
	}
	Se(t, "Errors occurred while running scheduled tasks");
}), De = (e, t) => {
	Ee.markDirty(), E.tasks.push({
		run: e,
		onError: t
	});
}, Oe = (e, t) => {
	D === null ? e() : E.notifies.push({
		run: e,
		onError: t
	});
}, ke = () => {
	E.isScheduled || (E.isScheduled = !0, je());
}, Ae = (e = !1) => {
	let t = D, n = we, r = [];
	D = /* @__PURE__ */ new Map(), we = e ? r : void 0;
	try {
		for (let t of E.schedulers) if (E.schedulers.delete(t), t.isDirty) try {
			t.runTask();
		} catch (n) {
			if (e && t.onError) try {
				t.onError(n);
			} catch (e) {
				r.push(e);
			}
			else r.push(n);
		}
	} finally {
		if (D = t, we = n, E.schedulers.clear(), E.isScheduled = !1, D === null) {
			let t = E.notifies;
			for (; t.length > 0;) {
				let { run: n, onError: i } = t.shift();
				try {
					n();
				} catch (t) {
					if (e && i) try {
						i(t);
					} catch (e) {
						r.push(e);
					}
					else r.push(t);
				}
			}
		}
	}
	Se(r, "Errors occurred during flushSync");
}, je = (() => {
	if (typeof MessageChannel < "u") {
		let e = null, t;
		return () => {
			if (!e) {
				let n = new MessageChannel();
				n.port1.onmessage = () => {
					e?.unref?.(), Ae(!0);
				}, e = n.port1, t = n.port2;
			}
			e.ref?.(), t.postMessage(null);
		};
	}
	return () => setTimeout(() => Ae(!0), 0);
})(), Me = (e) => {
	if (D !== null) return m && console.warn("flushTapSync was called from inside a render or commit. The flush is deferred until the current pass completes."), e();
	let t = E;
	E = {
		schedulers: /* @__PURE__ */ new Set(),
		tasks: [],
		notifies: [],
		isScheduled: !0
	};
	try {
		let t = e();
		return Ae(), t;
	} finally {
		let e = E;
		E = t;
		for (let t of e.tasks) E.tasks.push(t);
		if (E.tasks.length > 0 && Ee.markDirty(), e.schedulers.size > 0) {
			for (let t of e.schedulers) E.schedulers.add(t);
			ke();
		}
	}
}, Ne = (e) => typeof e == "object" && !!e && typeof e.then == "function", Pe = () => {}, Fe = (e) => {
	let t = e;
	switch (typeof t.status == "string" ? t.status !== "fulfilled" && t.status !== "rejected" && e.then(Pe, Pe) : (t.status = "pending", e.then((e) => {
		t.status === "pending" && (t.status = "fulfilled", t.value = e);
	}, (e) => {
		t.status === "pending" && (t.status = "rejected", t.reason = e);
	})), t.status) {
		case "fulfilled": return t.value;
		case "rejected": throw t.reason;
		default: throw e;
	}
}, Ie = (e, t) => {
	m && e.length !== t.length && console.error(`The final argument passed to a hook changed size between renders. The order and size of this array must remain constant.

Previous: [${e.join(", ")}]\nIncoming: [${t.join(", ")}]`);
	for (let n = 0; n < e.length && n < t.length; n++) if (!Object.is(e[n], t[n])) return !1;
	return !0;
};
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/core/helpers/commit.js
function Le(e) {
	if (e.length === 0) return;
	let t;
	for (let n = 0; n < e.length; n++) try {
		e[n]();
	} catch (e) {
		(t ??= []).push(e);
	}
	t !== void 0 && Se(t, "Errors during commit");
}
function Re(e) {
	let t = e.setup, n = e.setupDeps, r = e.generation, i;
	try {
		let e = t();
		if (e !== void 0 && typeof e != "function") throw Error(`An effect function must either return a cleanup function or nothing. Received: ${typeof e}`);
		i = e;
	} finally {
		e.generation === r ? (e.cleanup = i, e.deps = n) : i?.();
	}
}
var ze = (e) => e.setup === void 0 ? !1 : e.deps === null || e.setupDeps === void 0 || !Ie(e.deps, e.setupDeps);
function Be(e, t) {
	let n;
	for (let t of e) ze(t) && (n ??= []).push(t);
	if (n === void 0) return t;
	for (let e of n) if (e.deps = null, e.cleanup !== void 0) try {
		e.cleanup();
	} catch (e) {
		(t ??= []).push(e);
	} finally {
		e.cleanup = void 0;
	}
	for (let e of n) try {
		Re(e);
	} catch (e) {
		(t ??= []).push(e);
	}
	return t;
}
function Ve(e, t = !0) {
	let n;
	e.insertionCells !== null && t && (n = Be(e.insertionCells, n)), n = Be(e.effectCells, n), n !== void 0 && Se(n, "Errors during commit");
}
function He(e) {
	let t;
	for (let n of e) if (n.deps = null, n.cleanup) try {
		n.cleanup?.();
	} catch (e) {
		(t ??= []).push(e);
	} finally {
		n.cleanup = void 0;
	}
	t !== void 0 && Se(t, "Errors during cleanup");
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/react-hooks/useReducer.js
var Ue = (e, t, n) => {
	if (e.isNeverMounted) throw Error("Resource updated before mount");
	let r = !1, i = !0;
	e.root.unsettledCount++, e.root.dispatchUpdate(() => (r || (r = !0, n && e.root.changelog.length === 0 && !t.cell.isDirty && !t.hasEagerState && (t.prevState = t.cell.workInProgress, t.eagerState = n(t.cell.workInProgress, t.action), t.hasEagerState = !0, i = !Object.is(t.cell.current, t.eagerState), !i && !t.settled && (t.settled = !0, e.root.unsettledCount--))), i), () => (r = !0, i = !0, v(t), t.logged || (t.logged = !0, e.root.changelog.push(t)), !0));
}, We = (e, t, n, r, i) => {
	let a = r ? r(n) : n;
	m && e.devStrictMode && r && r(n);
	let o = {
		type: "reducer",
		workInProgress: a,
		current: a,
		isDirty: !1,
		queue: null,
		renderQueue: null,
		reducer: t,
		dispatch: (n) => {
			let r = p();
			if (r !== null) {
				if (r !== e) throw Error("Cannot update a resource while rendering a different resource.");
				(e.renderPendingCells ??= /* @__PURE__ */ new Set()).add(o), (o.renderQueue ??= []).push(n);
			} else Ue(e, {
				fiber: e,
				cell: o,
				action: n,
				hasEagerState: !1,
				eagerState: void 0,
				prevState: o.current,
				settled: !1,
				queued: !1,
				logged: !1
			}, i ? t : void 0);
		}
	};
	return o;
};
function Ge(e, t, n, r) {
	let i = f(), a = i.currentIndex++, o = i.cells[a], s = (() => {
		if (o !== void 0) return o.type === "reducer" ? o : ee();
		i.isFirstRender || S();
		let s = We(i, e, t, n, r);
		return i.cells[a] = s, s;
	})(), c = s.queue;
	if (c !== null) {
		let t = e === s.reducer;
		for (let n = 0; n < c.length; n++) {
			let r = c[n];
			!r.hasEagerState || !t || !Object.is(r.prevState, s.workInProgress) ? (r.prevState = s.workInProgress, r.eagerState = e(s.workInProgress, r.action), r.hasEagerState = !0, m && i.devStrictMode && (r.eagerState = e(s.workInProgress, r.action))) : m && i.devStrictMode && e(s.workInProgress, r.action), r.queued = !1, s.workInProgress = r.eagerState;
		}
		s.queue = null;
	}
	if (s.reducer = e, s.renderQueue !== null) {
		let t = s.workInProgress;
		for (let n of s.renderQueue) t = e(t, n);
		s.renderQueue = null, i.renderPendingCells?.delete(s), Object.is(t, s.workInProgress) || (x(i, s), s.workInProgress = t);
	}
	return s.isDirty && y(i, () => {
		s.current = s.workInProgress, s.isDirty = !1;
	}), [s.workInProgress, s.dispatch];
}
function Ke(e, t, n) {
	return Ge(e, t, n, !1);
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/react-hooks/useState.js
var qe = (e, t) => typeof t == "function" ? t(e) : t, Je = (e) => e === void 0 ? void 0 : typeof e == "function" ? e() : e;
function Ye(e) {
	return Ge(qe, e, Je, !0);
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/react-hooks/useMemo.js
var Xe = (e, t) => {
	y(e, () => {
		t.current = t.wip, t.currentDeps = t.wipDeps, t.wipIsRefreshing = !1, t.isDirty = !1;
	});
}, Ze = (e, t) => {
	let n = f(), r = n.currentIndex++, i = n.cells[r];
	if (i === void 0) {
		n.isFirstRender || S();
		let a = e();
		return m && n.devStrictMode && e(), i = {
			type: "memo",
			current: a,
			currentDeps: t,
			wip: a,
			wipDeps: t,
			wipIsRefreshing: !1,
			isDirty: !1
		}, n.cells[r] = i, a;
	}
	i.type !== "memo" && ee();
	let a = i;
	if (a.wipIsRefreshing && !n.isRefreshing && (a.wip = a.current, a.wipDeps = a.currentDeps, a.wipIsRefreshing = !1, a.isDirty = !1), !n.isRefreshing && Ie(a.wipDeps, t)) return a.isDirty && Xe(n, a), a.wip;
	let o = e();
	return m && n.devStrictMode && e(), a.wip = o, a.wipDeps = t, a.wipIsRefreshing = n.isRefreshing, a.isDirty || (a.isDirty = !0, b(n.root, () => {
		a.wip = a.current, a.wipDeps = a.currentDeps, a.wipIsRefreshing = !1, a.isDirty = !1;
	})), Xe(n, a), o;
}, Qe = (e, t) => Ze(() => e, t);
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/react-hooks/useInsertionEffect.js
function $e(e, t) {
	C(e, t, "insertion");
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/react-hooks/useEffectEvent.js
var et = (e) => ((...t) => {
	if (m && p()) throw Error("useEffectEvent cannot be called during render");
	return e.current(...t);
});
function tt(e) {
	let t = f(), n = T(e);
	return n.current !== e && y(t, () => {
		n.current = e;
	}), T(et(n)).current;
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/react-hooks/use.js
var nt = (e) => Ne(e) ? Fe(e) : fe(e), rt = !1, it = (e) => e + 1, at = (e, t, n) => () => {
	try {
		if (Object.is(e, t())) return n.current = 0, !1;
	} catch {}
	return !0;
}, ot = (e, t, n, r) => {
	let i = T(0), a = tt(at(t, n, i));
	w(() => e(() => {
		a() && r();
	}), [e, r]), w(() => {
		if (a()) {
			if (++i.current > 50) throw i.current = 0, Error("Maximum update depth exceeded. The result of getSnapshot should be cached to avoid an infinite loop.");
			r();
		}
	}, [
		e,
		t,
		n,
		r
	]);
}, st = (e, t, n = t) => {
	let r = f().isNeverMounted, i = r ? n() : t();
	!m || rt || r && n !== t || Object.is(i, t()) || (rt = !0, console.error("The result of getSnapshot should be cached to avoid an infinite loop"));
	let [, a] = Ke(it, 0);
	return ot(e, i, t, a), i;
}, ct = (e, t) => {}, lt = 0, ut = () => {
	let e = T(null);
	return e.current ??= `:tap${lt++}:`, e.current;
}, dt = (e, t, n) => {
	let r = () => {
		if (!e) return;
		let n = t();
		if (typeof e == "function") {
			let t = e(n);
			return typeof t == "function" ? t : () => e(null);
		}
		return e.current = n, () => {
			e.current = null;
		};
	};
	n == null ? w(r) : w(r, [...n, e]);
}, ft = /* @__PURE__ */ s(((e) => {
	var t = Symbol.for("react.transitional.element"), n = Symbol.for("react.portal"), r = Symbol.for("react.fragment"), i = Symbol.for("react.strict_mode"), a = Symbol.for("react.profiler"), o = Symbol.for("react.consumer"), s = Symbol.for("react.context"), c = Symbol.for("react.forward_ref"), l = Symbol.for("react.suspense"), u = Symbol.for("react.memo"), d = Symbol.for("react.lazy"), f = Symbol.for("react.activity"), p = Symbol.for("react.view_transition"), m = Symbol.iterator;
	function h(e) {
		return typeof e != "object" || !e ? null : (e = m && e[m] || e["@@iterator"], typeof e == "function" ? e : null);
	}
	var g = {
		isMounted: function() {
			return !1;
		},
		enqueueForceUpdate: function() {},
		enqueueReplaceState: function() {},
		enqueueSetState: function() {}
	}, _ = Object.assign, v = {};
	function y(e, t, n) {
		this.props = e, this.context = t, this.refs = v, this.updater = n || g;
	}
	y.prototype.isReactComponent = {}, y.prototype.setState = function(e, t) {
		if (typeof e != "object" && typeof e != "function" && e != null) throw Error("takes an object of state variables to update or a function which returns an object of state variables.");
		this.updater.enqueueSetState(this, e, t, "setState");
	}, y.prototype.forceUpdate = function(e) {
		this.updater.enqueueForceUpdate(this, e, "forceUpdate");
	};
	function b() {}
	b.prototype = y.prototype;
	function x(e, t, n) {
		this.props = e, this.context = t, this.refs = v, this.updater = n || g;
	}
	var S = x.prototype = new b();
	S.constructor = x, _(S, y.prototype), S.isPureReactComponent = !0;
	var ee = Array.isArray;
	function te() {}
	var C = {
		H: null,
		A: null,
		T: null,
		S: null
	}, w = Object.prototype.hasOwnProperty;
	function T(e, n, r) {
		var i = r.ref;
		return {
			$$typeof: t,
			type: e,
			key: n,
			ref: i === void 0 ? null : i,
			props: r
		};
	}
	function ne(e, t) {
		return T(e.type, t, e.props);
	}
	function re(e) {
		return typeof e == "object" && !!e && e.$$typeof === t;
	}
	function ie(e) {
		var t = {
			"=": "=0",
			":": "=2"
		};
		return "$" + e.replace(/[=:]/g, function(e) {
			return t[e];
		});
	}
	var ae = /\/+/g;
	function oe(e, t) {
		return typeof e == "object" && e && e.key != null ? ie("" + e.key) : t.toString(36);
	}
	function se(e) {
		switch (e.status) {
			case "fulfilled": return e.value;
			case "rejected": throw e.reason;
			default: switch (typeof e.status == "string" ? e.then(te, te) : (e.status = "pending", e.then(function(t) {
				e.status === "pending" && (e.status = "fulfilled", e.value = t);
			}, function(t) {
				e.status === "pending" && (e.status = "rejected", e.reason = t);
			})), e.status) {
				case "fulfilled": return e.value;
				case "rejected": throw e.reason;
			}
		}
		throw e;
	}
	function ce(e, r, i, a, o) {
		var s = typeof e;
		(s === "undefined" || s === "boolean") && (e = null);
		var c = !1;
		if (e === null) c = !0;
		else switch (s) {
			case "bigint":
			case "string":
			case "number":
				c = !0;
				break;
			case "object": switch (e.$$typeof) {
				case t:
				case n:
					c = !0;
					break;
				case d: return c = e._init, ce(c(e._payload), r, i, a, o);
			}
		}
		if (c) return o = o(e), c = a === "" ? "." + oe(e, 0) : a, ee(o) ? (i = "", c != null && (i = c.replace(ae, "$&/") + "/"), ce(o, r, i, "", function(e) {
			return e;
		})) : o != null && (re(o) && (o = ne(o, i + (o.key == null || e && e.key === o.key ? "" : ("" + o.key).replace(ae, "$&/") + "/") + c)), r.push(o)), 1;
		c = 0;
		var l = a === "" ? "." : a + ":";
		if (ee(e)) for (var u = 0; u < e.length; u++) a = e[u], s = l + oe(a, u), c += ce(a, r, i, s, o);
		else if (u = h(e), typeof u == "function") for (e = u.call(e), u = 0; !(a = e.next()).done;) a = a.value, s = l + oe(a, u++), c += ce(a, r, i, s, o);
		else if (s === "object") {
			if (typeof e.then == "function") return ce(se(e), r, i, a, o);
			throw r = String(e), Error("Objects are not valid as a React child (found: " + (r === "[object Object]" ? "object with keys {" + Object.keys(e).join(", ") + "}" : r) + "). If you meant to render a collection of children, use an array instead.");
		}
		return c;
	}
	function le(e, t, n) {
		if (e == null) return e;
		var r = [], i = 0;
		return ce(e, r, "", "", function(e) {
			return t.call(n, e, i++);
		}), r;
	}
	function ue(e) {
		if (e._status === -1) {
			var t = (0, e._result)();
			t.then(function(n) {
				(e._status === 0 || e._status === -1) && (e._status = 1, e._result = n, t.status === void 0 && (t.status = "fulfilled", t.value = n));
			}, function(n) {
				(e._status === 0 || e._status === -1) && (e._status = 2, e._result = n, t.status === void 0 && (t.status = "rejected", t.reason = n));
			}), e._status === -1 && (e._status = 0, e._result = t);
		}
		if (e._status === 1) return e._result.default;
		throw e._result;
	}
	var de = typeof reportError == "function" ? reportError : function(e) {
		if (typeof window == "object" && typeof window.ErrorEvent == "function") {
			var t = new window.ErrorEvent("error", {
				bubbles: !0,
				cancelable: !0,
				message: typeof e == "object" && e && typeof e.message == "string" ? String(e.message) : String(e),
				error: e
			});
			if (!window.dispatchEvent(t)) return;
		} else if (typeof process == "object" && typeof process.emit == "function") {
			process.emit("uncaughtException", e);
			return;
		}
		console.error(e);
	};
	function fe(e) {
		var t = C.T, n = {};
		n.types = t === null ? null : t.types, C.T = n;
		try {
			var r = e(), i = C.S;
			i !== null && i(n, r), typeof r == "object" && r && typeof r.then == "function" && r.then(te, de);
		} catch (e) {
			de(e);
		} finally {
			t !== null && n.types !== null && (t.types = n.types), C.T = t;
		}
	}
	function pe(e) {
		var t = C.T;
		if (t !== null) {
			var n = t.types;
			n === null ? t.types = [e] : n.indexOf(e) === -1 && n.push(e);
		} else fe(pe.bind(null, e));
	}
	var me = {
		map: le,
		forEach: function(e, t, n) {
			le(e, function() {
				t.apply(this, arguments);
			}, n);
		},
		count: function(e) {
			var t = 0;
			return le(e, function() {
				t++;
			}), t;
		},
		toArray: function(e) {
			return le(e, function(e) {
				return e;
			}) || [];
		},
		only: function(e) {
			if (!re(e)) throw Error("React.Children.only expected to receive a single React element child.");
			return e;
		}
	};
	e.Activity = f, e.Children = me, e.Component = y, e.Fragment = r, e.Profiler = a, e.PureComponent = x, e.StrictMode = i, e.Suspense = l, e.ViewTransition = p, e.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = C, e.__COMPILER_RUNTIME = {
		__proto__: null,
		c: function(e) {
			return C.H.useMemoCache(e);
		}
	}, e.addTransitionType = pe, e.cache = function(e) {
		return function() {
			return e.apply(null, arguments);
		};
	}, e.cacheSignal = function() {
		return null;
	}, e.cloneElement = function(e, t, n) {
		if (e == null) throw Error("The argument must be a React element, but you passed " + e + ".");
		var r = _({}, e.props), i = e.key;
		if (t != null) for (a in t.key !== void 0 && (i = "" + t.key), t) !w.call(t, a) || a === "key" || a === "__self" || a === "__source" || a === "ref" && t.ref === void 0 || (r[a] = t[a]);
		var a = arguments.length - 2;
		if (a === 1) r.children = n;
		else if (1 < a) {
			for (var o = Array(a), s = 0; s < a; s++) o[s] = arguments[s + 2];
			r.children = o;
		}
		return T(e.type, i, r);
	}, e.createContext = function(e) {
		return e = {
			$$typeof: s,
			_currentValue: e,
			_currentValue2: e,
			_threadCount: 0,
			Provider: null,
			Consumer: null
		}, e.Provider = e, e.Consumer = {
			$$typeof: o,
			_context: e
		}, e;
	}, e.createElement = function(e, t, n) {
		var r, i = {}, a = null;
		if (t != null) for (r in t.key !== void 0 && (a = "" + t.key), t) w.call(t, r) && r !== "key" && r !== "__self" && r !== "__source" && (i[r] = t[r]);
		var o = arguments.length - 2;
		if (o === 1) i.children = n;
		else if (1 < o) {
			for (var s = Array(o), c = 0; c < o; c++) s[c] = arguments[c + 2];
			i.children = s;
		}
		if (e && e.defaultProps) for (r in o = e.defaultProps, o) i[r] === void 0 && (i[r] = o[r]);
		return T(e, a, i);
	}, e.createRef = function() {
		return { current: null };
	}, e.forwardRef = function(e) {
		return {
			$$typeof: c,
			render: e
		};
	}, e.isValidElement = re, e.lazy = function(e) {
		return {
			$$typeof: d,
			_payload: {
				_status: -1,
				_result: e
			},
			_init: ue
		};
	}, e.memo = function(e, t) {
		return {
			$$typeof: u,
			type: e,
			compare: t === void 0 ? null : t
		};
	}, e.startTransition = fe, e.unstable_useCacheRefresh = function() {
		return C.H.useCacheRefresh();
	}, e.use = function(e) {
		return C.H.use(e);
	}, e.useActionState = function(e, t, n) {
		return C.H.useActionState(e, t, n);
	}, e.useCallback = function(e, t) {
		return C.H.useCallback(e, t);
	}, e.useContext = function(e) {
		return C.H.useContext(e);
	}, e.useDebugValue = function() {}, e.useDeferredValue = function(e, t) {
		return C.H.useDeferredValue(e, t);
	}, e.useEffect = function(e, t) {
		return C.H.useEffect(e, t);
	}, e.useEffectEvent = function(e) {
		return C.H.useEffectEvent(e);
	}, e.useId = function() {
		return C.H.useId();
	}, e.useImperativeHandle = function(e, t, n) {
		return C.H.useImperativeHandle(e, t, n);
	}, e.useInsertionEffect = function(e, t) {
		return C.H.useInsertionEffect(e, t);
	}, e.useLayoutEffect = function(e, t) {
		return C.H.useLayoutEffect(e, t);
	}, e.useMemo = function(e, t) {
		return C.H.useMemo(e, t);
	}, e.useOptimistic = function(e, t) {
		return C.H.useOptimistic(e, t);
	}, e.useReducer = function(e, t, n) {
		return C.H.useReducer(e, t, n);
	}, e.useRef = function(e) {
		return C.H.useRef(e);
	}, e.useState = function(e) {
		return C.H.useState(e);
	}, e.useSyncExternalStore = function(e, t, n) {
		return C.H.useSyncExternalStore(e, t, n);
	}, e.useTransition = function() {
		return C.H.useTransition();
	}, e.version = "19.3.1";
})), pt = /* @__PURE__ */ s(((e, t) => {
	t.exports = ft();
})), mt = /* @__PURE__ */ l(pt(), 1);
pt();
var ht = () => p() !== null, O = mt.default, gt = (e) => ht() ? Ye(e) : O.useState(e), _t = (e, t, n) => ht() ? Ke(e, t, n) : O.useReducer(e, t, n), vt = (e) => ht() ? T(e) : O.useRef(e), yt = (e, t) => ht() ? Ze(e, t) : O.useMemo(e, t), bt = (e, t) => ht() ? Qe(e, t) : O.useCallback(e, t), k = (e, t) => ht() ? w(e, t) : O.useEffect(e, t), xt = (e, t) => ht() ? $e(e, t) : O.useInsertionEffect(e, t), { Activity: St, Component: Ct, Profiler: wt, PureComponent: Tt, StrictMode: Et, ViewTransition: Dt, act: Ot, addTransitionType: kt, cache: At, cacheSignal: jt, captureOwnerStack: Mt, createFactory: Nt, createRef: Pt, startTransition: Ft, unstable_act: It, unstable_useCacheRefresh: Lt, useActionState: Rt, useOptimistic: zt, useTransition: Bt, version: Vt, __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: Ht, __COMPILER_RUNTIME: Ut, __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED: Wt } = O;
O.Fragment, O.Children, O.Suspense;
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/core/react-dispatcher.js
var Gt = {
	useState: Ye,
	useReducer: Ke,
	useRef: T,
	useMemo: Ze,
	useCallback: Qe,
	useEffect: w,
	useLayoutEffect: w,
	useInsertionEffect: $e,
	useEffectEvent: tt,
	useContext: fe,
	use: nt,
	useSyncExternalStore: st,
	useDebugValue: ct,
	useId: ut,
	useImperativeHandle: dt,
	useMemoCache: xe
}, Kt = mt.default, qt = Kt.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE ?? Kt.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED, Jt = qt == null ? null : "H" in qt ? {
	get current() {
		return qt.H;
	},
	set current(e) {
		qt.H = e;
	}
} : "ReactCurrentDispatcher" in qt ? {
	get current() {
		return qt.ReactCurrentDispatcher.current;
	},
	set current(e) {
		qt.ReactCurrentDispatcher.current = e;
	}
} : null;
function Yt(e) {
	if (!Jt) return e();
	let t = Jt.current;
	Jt.current = Gt;
	try {
		return e();
	} finally {
		Jt.current = t;
	}
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/core/ResourceFiber.js
function Xt(e, t, n = void 0, r) {
	return {
		hook: e,
		root: t,
		markDirty: n,
		devStrictMode: r,
		cells: [],
		effectCells: [],
		insertionCells: null,
		hostCells: null,
		contextDeps: null,
		wipContextDeps: null,
		wipCommitCallbacks: null,
		memoCache: {
			current: null,
			workInProgress: null,
			refreshedIndices: null,
			index: 0
		},
		renderPendingCells: null,
		currentIndex: 0,
		isRefreshing: !1,
		isFirstRender: !0,
		isMounted: !1,
		isReleased: !1,
		isNeverMounted: !0
	};
}
function Zt(e) {
	e.wipCommitCallbacks = null, e.wipContextDeps = null, e.memoCache.workInProgress = null, e.memoCache.refreshedIndices = null;
}
function Qt(e, t, n) {
	try {
		t ? (e.isReleased = !0, e.insertionCells !== null && He(e.insertionCells)) : e.isMounted && (e.isMounted = !1, He(e.effectCells));
	} catch (e) {
		(n ??= []).push(e);
	}
	if (e.hostCells !== null) {
		for (let r of e.hostCells) if (r.fiber !== null && (n = Qt(r.fiber, t, n)), r.fibers !== null) for (let { fiber: e } of r.fibers.values()) n = Qt(e, t, n);
	}
	return n;
}
function $t(e, t = !0) {
	let n;
	t && (n = Qt(e, !0, n)), n = Qt(e, !1, n), n !== void 0 && Se(n, "Errors during cleanup");
}
function en(e) {
	let t;
	for (let n of e) n.isReleased && (t = Qt(n, !0, t));
	for (let n of e) t = Qt(n, !1, t);
	t !== void 0 && Se(t, "Errors during cleanup");
}
function tn(e, t) {
	if (e.renderPendingCells !== null) {
		for (let t of e.renderPendingCells) t.renderQueue = null;
		e.renderPendingCells.clear();
	}
	let n = 0, r, i = e.isRefreshing;
	e.isRefreshing = i || (p()?.isRefreshing ?? !1);
	try {
		do {
			if (++n > 25) throw Error("Too many re-renders. tap limits the number of renders to prevent an infinite loop.");
			e.memoCache.index = 0, d(e, () => {
				r = Yt(() => e.hook(...t));
			});
		} while ((e.renderPendingCells?.size ?? 0) > 0);
	} catch (t) {
		throw Zt(e), t;
	} finally {
		e.isRefreshing = i;
	}
	return he(e), r;
}
function nn(e) {
	let t = e.wipCommitCallbacks;
	e.wipCommitCallbacks = null;
	let n = m && !e.isMounted && e.devStrictMode === "root";
	e.isMounted = !0, e.isNeverMounted = !1, t !== null && (e.contextDeps = e.wipContextDeps, g(e.root), e.memoCache.workInProgress !== null && (e.memoCache.current = e.memoCache.workInProgress, e.memoCache.workInProgress = null, e.memoCache.refreshedIndices = null), Le(t)), n && (Ve(e, t !== null), $t(e, !1), e.isMounted = !0), Ve(e, !n && t !== null);
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/hooks/utils/useDevStrictMode.js
var rn = () => {
	let e = f();
	return e.devStrictMode ? e.isFirstRender ? "child" : "root" : null;
}, an = () => null, on = () => {
	if (!m) return an;
	let e = vt(0);
	gt(() => e.current++);
	let t = e.current === 2, n = vt(!1), r = vt(!0);
	return r.current = !0, k(() => {
		mt.default.version?.startsWith("18.") && (r.current || (n.current = !0), r.current = !1);
	}, []), () => t || n.current ? "child" : null;
}, sn = () => p() ? rn : on(), cn = (e) => {
	let t = f(), n = t.currentIndex++, r = t.cells[n], i;
	if (r === void 0) {
		t.isFirstRender || S();
		let r = e instanceof Map;
		i = {
			type: "host",
			fiber: r ? null : e,
			fibers: r ? e : null
		}, t.cells[n] = i, (t.hostCells ??= []).push(i);
	} else r.type !== "host" && ee(), i = r;
	return i.fibers === null && i.fiber !== e && y(t, () => {
		i.fiber = e;
	}), i;
}, ln = (e, t) => {
	if (!(e instanceof Map)) return t(e);
	for (let { fiber: n } of e.values()) t(n);
}, un = (e) => {
	e.isReleased = !1;
}, dn = (e) => {
	e.isReleased = !0, e.isMounted || queueMicrotask(() => {
		e.isReleased && $t(e, !0);
	});
}, fn = (e) => {
	xt(() => (ln(e, un), () => ln(e, dn)), [e]), k(() => () => {
		en(e instanceof Map ? Array.from(e.values(), ({ fiber: e }) => e) : [e]);
	}, [e]);
}, pn = (e) => p() ? cn(e) : (fn(e), null), mn = () => {
	let e = vt(0), t = e.current, n = f();
	return {
		version: t,
		markDirty: yt(() => () => {
			e.current++, n.markDirty?.();
		}, [n]),
		root: n.root
	};
}, hn = () => {
	let [e] = gt(() => h((e, t) => {
		let i = !1;
		r((t) => (i = !e(), i ? t : t + 1)), i || n(() => e() && t());
	})), [t, n] = _t((t, n) => (_(e, t), t + +!!n()), 0), [, r] = gt(0);
	return _(e, t), {
		root: e,
		version: t,
		markDirty: void 0
	};
}, gn = () => {
	let e = sn(), t = p() === null, n = t ? e() : null, { root: r, version: i, markDirty: a } = t ? hn() : mn();
	return {
		version: i,
		createFiber: bt((i, o, s) => Xt(i, r, s ? () => {
			s(), a?.();
		} : a, t ? n : e()), [])
	};
}, _n = (e) => e(), vn = (e) => {
	let t = [];
	for (let n of e) try {
		n();
	} catch (e) {
		t.push(e);
	}
	Se(t, "Errors occurred while notifying Tap root subscribers");
}, yn = (e, t, n, r) => {
	let i = new Te(() => c.handleUpdate(), r), a = [], o = h((e, t) => {
		(a.length !== 0 || e()) && (a.push(t), i.markDirty());
	}, r), s = Xt(_n, o, void 0, t), c = {
		scheduler: i,
		queue: a,
		fiber: s,
		subscribers: /* @__PURE__ */ new Set(),
		pendingHostRender: !1,
		isMounted: !1,
		hasRendered: !1,
		committedRender: e,
		context: /* @__PURE__ */ new Map(),
		value: void 0,
		applyQueue: () => {
			_(o, o.committedVersion);
			for (let e of a) m && s.devStrictMode && e(), e();
			return _(o, o.committedVersion + o.changelog.length), a.length;
		},
		publish: (e, t) => {
			i.isDirty || o.committedVersion !== t || c.value === e || (c.value = e, Oe(() => vn(c.subscribers), r));
		},
		finishFlush: (e, t, n) => {
			g(o), a.splice(0, n), c.pendingHostRender = !1, a.length === 0 && i.settle(), c.isMounted && nn(s), c.publish(e, t);
		},
		handleUpdate: () => {
			let e = c.applyQueue(), t;
			try {
				m && s.devStrictMode && se(c.context, () => tn(s, [c.committedRender])), t = se(c.context, () => tn(s, [c.committedRender]));
			} catch (e) {
				if (_(o, o.committedVersion), Ne(e)) {
					let t = () => {
						c.isMounted && i.markDirty();
					};
					e.then(t, t);
					return;
				}
				if (c.isMounted) {
					c.pendingHostRender = !0, n((e) => e + 1);
					return;
				}
				throw e;
			}
			if (i.isDirty) throw Error("Scheduler is dirty, this should never happen");
			c.finishFlush(t, o.version, e);
		}
	};
	return c;
}, bn = (e) => {
	let t = p() === null, n = p()?.root.onError, [, r] = gt(0), i = sn(), a = vt(null), o = a.current ??= yn(e, i(), r, n), s = oe(), c = o.scheduler.isDirty || o.pendingHostRender ? o.applyQueue() : 0, l = se(s, () => tn(o.fiber, [e])), u = {
		render: e,
		context: s,
		value: l,
		drained: c,
		wip: o.fiber.wipCommitCallbacks,
		version: o.fiber.root.version,
		processed: !1
	};
	return o.hasRendered || (o.hasRendered = !0, o.committedRender = e, o.context = s, o.value = l), k(() => (o.isMounted = !0, () => {
		o.isMounted = !1;
	}), [o]), pn(o.fiber), k(() => {
		m && t && (o.fiber.devStrictMode ??= i()), u.processed ? o.fiber.isMounted || (nn(o.fiber), o.queue.length && !o.scheduler.isDirty && o.scheduler.markDirty()) : (u.processed = !0, o.committedRender = u.render, o.context = u.context, o.fiber.wipCommitCallbacks === u.wip ? u.drained > 0 && o.fiber.root.version === u.version ? o.finishFlush(u.value, u.version, u.drained) : (nn(o.fiber), o.publish(u.value, u.version)) : o.scheduler.isDirty || o.handleUpdate());
	}), yt(() => ({
		getValue: () => o.value,
		subscribe: (e) => (o.subscribers.add(e), () => o.subscribers.delete(e))
	}), [o]);
}, xn = (e, t) => {
	let n = !1, r = Xt(bn, h((i, a) => {
		i() && (a(), De(() => {
			!n && r.isMounted && (m && r.devStrictMode && tn(r, [e]), tn(r, [e]), nn(r));
		}, t?.onError));
	}, t?.onError), void 0, m ? "root" : null), i = () => {
		try {
			return m && r.devStrictMode && tn(r, [e]), tn(r, [e]);
		} catch (e) {
			throw Ne(e) ? Error("createTapRoot suspended during its initial render; resolve the data first or use useTapRoot under a Suspense boundary.") : e;
		}
	}, a = () => Me(() => De(() => {
		n || nn(r);
	})), o = () => {
		n || (n = !0, $t(r));
	}, s, c = () => s ??= i();
	if (!t?.mountOnSubscribe) {
		let e = c();
		return a(), {
			...e,
			unmount: o
		};
	}
	let l = 0, u = () => De(() => {
		l === 0 && r.isMounted && $t(r, !1);
	}, t?.onError);
	return {
		getValue: () => c().getValue(),
		subscribe: (e) => {
			let t = c().subscribe(e);
			if (l++ === 0 && !r.isMounted && !n) try {
				a();
			} catch (e) {
				try {
					$t(r, !1);
				} finally {
					l--, t();
				}
				throw e;
			}
			let i = !0;
			return () => {
				i && (i = !1, t(), --l === 0 && u());
			};
		},
		unmount: o
	};
};
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/core/resource.js
function Sn(e) {
	return (...t) => ({
		hook: e,
		args: t
	});
}
// node_modules/.pnpm/@assistant-ui+tap@0.9.27_@types+react@19.3.3_react@19.3.1/node_modules/@assistant-ui/tap/dist/hooks/useResource.js
var Cn = (e, t) => ({
	fiber: e,
	key: t,
	currentDeps: null,
	current: null,
	wipDeps: null,
	wip: null
});
function wn(e) {
	let { version: t, createFiber: n } = gn(), r = vt(null), i = r.current ??= Cn(n(e.hook, e.key), e.key), a = yt(() => i.fiber.hook === e.hook && i.key === e.key && !i.fiber.isReleased ? i.fiber : n(e.hook, e.key), [
		i,
		e.hook,
		e.key,
		n
	]);
	i.wipDeps = i.currentDeps, i.wip = i.current;
	let o = [
		a,
		t,
		e.args
	];
	(p()?.isRefreshing || _e(a) || i.currentDeps === null || !Ie(i.currentDeps, o)) && (i.wipDeps = o, i.wip = { value: tn(a, e.args) });
	let s = i.wip, c = pn(a);
	return k(() => {
		if (i.currentDeps = i.wipDeps, i.current = i.wip, i.fiber = a, i.key = e.key, nn(a), c !== null) return () => {
			c.fiber !== a && $t(a, !0);
		};
	}, [
		i,
		c,
		a,
		e.key,
		s
	]), s.value;
}
// node_modules/.pnpm/statewire@0.34.2_@modelcontextprotocol+server@2.5.0_@types+react@19.3.3_react@19.3.1_ws@8.23.1/node_modules/statewire/dist/host/engine.js
var A = class extends Error {
	code;
	payload;
	constructor(e, t) {
		super(e), this.name = "StatewireReject", t?.code !== void 0 && (this.code = t.code), t?.payload !== void 0 && (this.payload = t.payload);
	}
}, Tn = (e) => typeof e == "object" && !!e && !Array.isArray(e), En = (e) => {
	if (typeof e != "object" || !e) return !1;
	let t = Object.getPrototypeOf(e);
	return t === Object.prototype || t === null;
}, Dn = (e, t) => e === "__proto__" || e === "prototype" && t === "constructor", On = (e, t, n) => {
	let r, i = "", a = e;
	for (let e = 0; e < t.length; e++) {
		let o = t[e], s = n === "resolve" || n === "parent" && e < t.length - 1;
		if (n !== "read") {
			if (typeof o == "number") {
				if (!Array.isArray(a) || !Number.isInteger(o) || o < 0 || s && o >= a.length) return;
			} else if (typeof o != "string" || Dn(o, t[e - 1]) || !En(a) || s && !Object.hasOwn(a, o)) return;
		}
		r = a, i = o, a = typeof a == "object" && a && Object.hasOwn(a, o) ? a[o] : void 0;
	}
	return {
		parent: r,
		key: i,
		leaf: a
	};
}, kn = (e, t) => {
	let n = (e) => {
		throw Error(`statewire: ${e} is not supported ${t}`);
	};
	return {
		defineProperty: () => n("defineProperty"),
		setPrototypeOf: () => n("setPrototypeOf"),
		preventExtensions: () => n("preventExtensions"),
		ownKeys: () => Reflect.ownKeys(e()),
		getOwnPropertyDescriptor: (t, n) => {
			let r = e(), i = Reflect.getOwnPropertyDescriptor(r, n);
			if (i) return {
				...i,
				configurable: !Array.isArray(r) || n !== "length"
			};
		}
	};
}, An = Symbol("statewire.draft"), jn = (e) => {
	if (typeof e != "object" || !e) return !1;
	if (Array.isArray(e)) return !0;
	let t = Object.getPrototypeOf(e);
	return t === Object.prototype || t === null;
}, Mn = (e) => typeof e == "object" && e ? e[An] : void 0, Nn = (e) => e.copy ?? e.base, Pn = (e) => {
	e.copy ??= e.isArray ? e.base.slice() : { ...e.base };
}, Fn = (e) => {
	for (let t = e; t && !t.modified; t = t.parent) t.modified = !0;
}, In = (e) => {
	for (let t of Object.keys(e)) {
		let n = e[t], r = Mn(n);
		r ? e[t] = Ln(r) : jn(n) && In(n);
	}
}, Ln = (e) => {
	if (!e.modified) return e.base;
	let t = e.copy;
	for (let n of Object.keys(t)) {
		let r = t[n], i = Mn(r);
		i ? t[n] = Ln(i) : e.assigned?.has(n) && jn(r) && In(r);
	}
	return t;
}, Rn = (e, t) => {
	if (!jn(e)) throw Error("statewire: cannot record mutations on primitive state");
	let n = [], r = /* @__PURE__ */ new Set(), i = (e) => {
		let t = e.join("\0");
		r.has(t) || (r.add(t), n.push(e));
	}, a = (e, t, n) => {
		let r = {
			base: e,
			copy: null,
			modified: !1,
			isArray: Array.isArray(e),
			parent: t,
			path: n,
			proxy: null,
			assigned: null
		}, o = (e) => {
			typeof e == "string" && i(r.isArray ? r.path : [...r.path, e]);
		};
		return r.proxy = new Proxy(e, {
			get: (e, t) => {
				if (t === An) return r;
				let i = Nn(r)[t];
				if (typeof t == "symbol" || Mn(i)) return i;
				if (jn(i) && i === r.base[t]) {
					Pn(r);
					let e = a(i, r, [...n, r.isArray ? Number(t) : t]);
					return r.copy[t] = e.proxy, e.proxy;
				}
				return i;
			},
			set: (e, t, n) => {
				let i = Nn(r);
				return Object.hasOwn(i, t) && i[t] === n || (Pn(r), Fn(r), o(t), r.copy[t] = n, (r.assigned ??= /* @__PURE__ */ new Set()).add(t)), !0;
			},
			deleteProperty: (e, t) => (Object.hasOwn(Nn(r), t) && (Pn(r), Fn(r), o(t), delete r.copy[t]), !0),
			has: (e, t) => t === An || Reflect.has(Nn(r), t),
			...kn(() => Nn(r), "inside a mutator")
		}), r;
	}, o = a(e, null, []);
	return t(o.proxy), {
		state: Ln(o),
		changedPaths: n
	};
}, zn = 1024, Bn = 1e3, Vn = 4096, Hn = 15e3, Un = 5e3, Wn = 1024, Gn = 1024, Kn = 16384, qn = 2592e6, j = (e) => {
	throw Error(`statewire: protocol error: invalid document: ${e}`);
}, Jn = /^[A-Za-z_$][\w$]*$/, Yn = (e, t = "") => {
	let n = t;
	for (let t of e) n += typeof t == "number" ? `[${t}]` : Jn.test(t) ? n === "" ? t : `.${t}` : `[${JSON.stringify(t)}]`;
	return n === "" ? "the root" : n;
}, Xn = (e) => {
	if (e === void 0) return "undefined";
	if (typeof e == "number") return `the number ${e}`;
	if (typeof e == "function") return "a function";
	if (typeof e == "symbol") return "a symbol";
	if (typeof e == "bigint") return "a bigint";
	let t = Object.getPrototypeOf(e)?.constructor;
	return typeof t == "function" && t.name ? `a ${t.name}` : "an object with a custom prototype";
}, M = class extends Error {
	path;
	found;
	constructor(e, t, n, r = "") {
		super(`statewire: can't encode ${e} at ${Yn(t, r)}: ${n}`), this.name = "StatewireValueError", this.path = t, this.found = e;
	}
}, Zn = (e) => (t, n, r) => {
	throw new M(n, t, r, e);
}, Qn = (e, t, n) => j(`${t} at ${Yn(e)}: ${n}`), N = (e, t) => {
	let n = t === void 0 ? [] : [t];
	for (let t = e; t !== null && t.key !== void 0; t = t.parent) n.push(t.key);
	return n.reverse();
}, $n = (e, t, n, r, i) => {
	let a = () => N(t, n);
	if (Array.isArray(e)) {
		Object.getOwnPropertySymbols(e).length > 0 && r(a(), "a symbol key", "keys must be strings");
		let t = 0;
		for (let n = 0; n < e.length; n++) {
			let i = Object.getOwnPropertyDescriptor(e, n);
			i === void 0 ? t++ : "value" in i && i.enumerable || r([...a(), n], "an accessor or hidden property", "properties must be enumerable data");
		}
		return Object.getOwnPropertyNames(e).length !== e.length - t + 1 && r(a(), "an array with extra properties", "arrays hold only indices"), null;
	}
	let o = Reflect.ownKeys(e), s = n, c = [];
	for (let t of o) {
		typeof t != "string" && r(a(), "a symbol key", "keys must be strings");
		let n = Object.getOwnPropertyDescriptor(e, t);
		"value" in n && n.enumerable || r([...a(), t], "an accessor or hidden property", "properties must be enumerable data"), !i && Dn(t, s) && r([...a(), t], "an unsafe key", "it could pollute prototypes"), n.value === void 0 ? i || r([...a(), t], "undefined", "JSON has no undefined") : c.push(t);
	}
	return c;
}, er = "integers must be within the safe integer range, so every client reads them exactly", tr = (e, t, n, r, i = 240) => {
	if (e === null || typeof e == "boolean" || typeof e == "string" || typeof e == "number" && (Number.isSafeInteger(e) || Number.isFinite(e) && !Number.isInteger(e))) return e;
	let a = [], o = /* @__PURE__ */ new Set(), s = (e, s, c) => {
		if (e === null || typeof e == "boolean" || typeof e == "string") return e;
		if (typeof e == "number") return t && !Number.isFinite(e) ? null : ((!Number.isFinite(e) || Number.isInteger(e) && !Number.isSafeInteger(e)) && r(N(s, c), Xn(e), er), e);
		if (t && e instanceof Date) return (!Number.isFinite(e.getTime()) || e.getUTCFullYear() < 1 || e.getUTCFullYear() > 9999) && r(N(s, c), Number.isFinite(e.getTime()) ? `the date ${e.toISOString()}` : "an invalid date", "dates must have a year from 0001 to 9999"), n.push({
			path: N(s, c),
			type: "date"
		}), e.toISOString();
		if (!Array.isArray(e) && !En(e)) return r(N(s, c), Xn(e), e === void 0 ? "leave it out, or use null" : "documents hold null, booleans, numbers, strings, dates, arrays and plain objects");
		a.length >= i && r(N(s, c), "a value", "it is nested deeper than 240"), o.has(e) && r(N(s, c), "a cycle", "a value can't contain itself");
		let l = $n(e, s, c, r, t);
		o.add(e);
		let u = l === null ? [] : {};
		return a.push({
			src: e,
			out: u,
			keys: l,
			i: 0,
			parent: s,
			key: c
		}), u;
	}, c = s(e, null, void 0);
	for (; a.length > 0;) {
		let e = a[a.length - 1];
		if (e.keys === null) {
			let n = e.src;
			if (e.i < n.length) {
				let i = e.i++, a = n[i];
				a === void 0 && !t && r(N(e, i), "undefined", "JSON has no undefined"), e.out.push(a === void 0 ? null : s(a, e, i));
				continue;
			}
		} else if (e.i < e.keys.length) {
			let t = e.keys[e.i++];
			Object.defineProperty(e.out, t, {
				value: s(e.src[t], e, t),
				enumerable: !0,
				writable: !0,
				configurable: !0
			});
			continue;
		}
		a.pop(), o.delete(e.src);
	}
	return c;
}, nr = (e, t) => {
	let n = t === void 0 ? [] : [t];
	for (let t = e; t !== null && t.key !== void 0; t = t.parent) n.push(t.key);
	return JSON.stringify(n.reverse());
}, rr = (e) => {
	let t = [], n = (e, n, r) => {
		if (e === null || typeof e == "boolean" || typeof e == "string") return;
		if (typeof e == "number") {
			(!Number.isFinite(e) || Number.isInteger(e) && !Number.isSafeInteger(e)) && j(`number at ${nr(n, r)} must be finite and within the safe integer range`);
			return;
		}
		if (e instanceof Date) {
			(!Number.isFinite(e.getTime()) || e.getUTCFullYear() < 1 || e.getUTCFullYear() > 9999) && j(`date at ${nr(n, r)} must have a year from 0001 to 9999`);
			return;
		}
		!Array.isArray(e) && !En(e) && j(`unsupported value at ${nr(n, r)}`);
		let i = n === null ? 0 : n.depth + 1;
		i >= 240 && j(`value at ${nr(n, r)} is nested deeper than 240`), t.push({
			value: e,
			key: r,
			parent: n,
			depth: i
		});
	};
	for (n(e, null, void 0); t.length > 0;) {
		let e = t.pop(), { value: r } = e;
		if (Array.isArray(r)) for (let t = 0; t < r.length; t++) n(r[t], e, t);
		else for (let t of Object.keys(r)) Dn(t, e.key) && j(`unsafe key at ${nr(e, t)}`), n(r[t], e, t);
	}
}, P = (e, t = "") => {
	let n = [], r = tr(e, !0, n, Zn(t));
	return n.length ? {
		value: r,
		meta: n
	} : { value: r };
}, ir = (e) => {
	let t = tr(e, !1, [], Qn, 241);
	if (!En(t) || !Object.hasOwn(t, "value") || Object.keys(t).some((e) => e !== "value" && e !== "meta")) return j("expected an object with value and optional meta");
	let n = t.value;
	return Object.hasOwn(t, "meta") ? Array.isArray(t.meta) ? sr(n, t.meta, {
		rejectUnknown: !0,
		canonical: !0
	}) : j("meta must be an array") : n;
}, ar = /^(?!0000)([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):([0-5][0-9]):([0-5][0-9])(?:\.([0-9]{1,3}))?(?:Z|([+-])([01][0-9]|2[0-3]):([0-5][0-9]))$/, or = (e) => {
	let t = ar.exec(e);
	if (t === null) return;
	let [n, r, i, a, o, s, c, l, u, d] = t.slice(1), f = /* @__PURE__ */ new Date(0);
	if (f.setUTCFullYear(Number(n), Number(r) - 1, Number(i)), f.getUTCMonth() !== Number(r) - 1) return;
	let p = l === void 0 ? 0 : (l === "-" ? -1 : 1) * (Number(u) * 60 + Number(d));
	f.setUTCHours(Number(a), Number(o) - p, Number(s), Number((c ?? "").padEnd(3, "0")));
	let m = f.getUTCFullYear();
	return m >= 1 && m <= 9999 ? f : void 0;
}, sr = (e, t, { rejectUnknown: n = !1, canonical: r = !1 } = {}) => {
	if (!Array.isArray(t)) return j("meta must be an array");
	let i = /* @__PURE__ */ new Set();
	for (let a of t) {
		if (!En(a) || !Array.isArray(a.path) || r && Object.keys(a).some((e) => e !== "path" && e !== "type") || !a.path.every((e) => typeof e == "string" || typeof e == "number" && Number.isSafeInteger(e) && e >= 0)) return j("meta entry requires a path array and type date");
		if (a.type !== "date") {
			n && j(`unknown meta type: ${String(a.type)}`);
			continue;
		}
		let t = a.path, o = JSON.stringify(t);
		i.has(o) && j(`duplicate meta path ${o}`), i.add(o);
		let s = On(e, t, "resolve");
		if (!s || typeof s.leaf != "string") return j(`meta path ${o} must resolve to a string`);
		let c = or(s.leaf);
		if (c === void 0 || r && c.toISOString() !== s.leaf) return j(`invalid date at meta path ${o}`);
		s.parent === void 0 ? e = c : s.parent[s.key] = c;
	}
	return e;
}, cr = (e, t) => {
	typeof process > "u" && console.warn(`statewire: stripped unsafe key "${e}"` + (t === void 0 ? "" : ` under "${t}"`));
}, lr = (e, t) => {
	typeof process > "u" && console.warn(`statewire: replaced ${e} with null` + (t.length === 0 ? "" : ` at ${t.join(".")}`) + "; numbers must be finite and within the safe integer range");
}, ur = "documents hold null, booleans, numbers, strings, dates, arrays and plain objects", dr = (e) => {
	let t = Object.getPrototypeOf(e);
	return t === Object.prototype || t === null || Array.isArray(e);
}, fr = (e) => typeof e == "function" ? "a function" : typeof e == "symbol" ? "a symbol" : typeof e == "bigint" ? "a bigint" : `a ${Object.getPrototypeOf(e).constructor?.name || "object with a custom prototype"}`, pr = (e, t, n, r, i) => {
	if (e instanceof Date) {
		let t = e.getUTCFullYear();
		if (!Number.isFinite(e.getTime()) || t < 1 || t > 9999) throw new M(Number.isFinite(e.getTime()) ? `the date ${e.toISOString()}` : "an invalid date", [...n], "dates must have a year from 0001 to 9999");
		return new Date(e.getTime());
	}
	if (typeof e == "object" && e) {
		if (!dr(e)) throw new M(fr(e), [...n], ur);
		if (i.has(e)) throw new M("a cycle", [...n], "a value can't contain itself");
		if (n.length >= 240) throw r === "receive" ? Error(`statewire: protocol error: value at ${Yn([...n])} is nested deeper than 240`) : new M("a value", [...n], "it is nested deeper than 240");
		let a = Object.getOwnPropertyDescriptors(e);
		for (let t of Reflect.ownKeys(a)) {
			let r = a[t];
			if (Array.isArray(e) && t === "length") continue;
			let i = [...n, String(t)];
			if (typeof t == "symbol") throw new M("a symbol key", [...n], "keys must be strings");
			if (!("value" in r) || !r.enumerable) throw new M("an accessor or hidden property", i, "properties must be enumerable data");
			if (Array.isArray(e) && !(/^(0|[1-9]\d*)$/.test(t) && Number(t) < e.length)) throw new M("an array with extra properties", [...n], "arrays hold only indices");
		}
		i.add(e);
		let o;
		if (Array.isArray(e)) o = Array.from({ length: e.length }, (e, t) => {
			let o = a[t]?.value;
			return o === void 0 ? null : pr(o, void 0, [...n, t], r, i);
		});
		else {
			let e = {};
			for (let o of Object.keys(a)) {
				if (Dn(o, t) && r === "receive") {
					cr(o, t);
					continue;
				}
				let s = a[o].value;
				s !== void 0 && Object.defineProperty(e, o, {
					value: pr(s, o, [...n, o], r, i),
					enumerable: !0,
					writable: !0,
					configurable: !0
				});
			}
			o = e;
		}
		return i.delete(e), o;
	}
	if (typeof e == "function" || typeof e == "symbol" || typeof e == "bigint") throw new M(fr(e), [...n], ur);
	if (typeof e == "number") {
		if (!Number.isFinite(e)) {
			if (r === "receive") throw Error(`statewire: protocol error: the number ${e} at ${Yn([...n])} is not JSON`);
			return null;
		}
		if (Number.isInteger(e) && !Number.isSafeInteger(e)) {
			if (r === "write") throw new M(`the number ${e}`, [...n], "integers must be within the safe integer range, so every client reads them exactly");
			return lr(e, n), null;
		}
	}
	return e;
}, mr = (e) => (t, n, r = n === void 0 ? [] : [n]) => pr(t, n, r, e, /* @__PURE__ */ new Set()), hr = mr("write"), gr = mr("load"), F = (e) => /* @__PURE__ */ Error(`Statewire cannot apply ${e.op} at path: ${e.path.join(".")}`), _r = (e, t) => {
	let n = 0;
	for (let r = t; r > 0; --r) {
		if (n >= e.length) return -1;
		n += e.codePointAt(n) > 65535 ? 2 : 1;
	}
	return n;
}, vr = (e) => {
	let t = 0;
	for (let n = 0; n < e.length; n += 1) e.codePointAt(n) > 65535 && (n += 1), t += 1;
	return t;
}, yr = null, br = (e, t, n) => {
	if (typeof t.value != "string") throw F(t);
	let r = yr !== null && yr.str === e && yr.count === n ? e.length : _r(e, n);
	if (r < 0) throw F(t);
	let i = e.slice(0, r) + t.value + e.slice(r);
	return r === e.length && (yr = {
		str: i,
		count: n + vr(t.value)
	}), i;
}, xr = (e, t) => {
	let n = t.path[t.path.length - 1], r = On(e.state, t.path.slice(0, -1), "resolve");
	if (r === void 0 || typeof n != "number" || !Number.isInteger(n) || n < 0) throw F(t);
	let i = r.leaf;
	if (Array.isArray(i)) {
		if (n > i.length) throw F(t);
		i.splice(n, 0, t.value === void 0 ? null : gr(t.value));
	} else if (typeof i == "string") {
		let a = br(i, t, n);
		t.path.length === 1 ? e.state = a : r.parent[r.key] = a;
	} else throw F(t);
}, Sr = (e, t, n) => {
	if (t >= e.length) throw F(n);
	n.op === "replace" ? e[t] = n.value === void 0 ? null : gr(n.value) : e.splice(t, 1);
}, Cr = (e, t, n) => {
	if (n.op === "replace") e[t] = gr(n.value, t);
	else {
		if (!Object.hasOwn(e, t)) throw F(n);
		delete e[t];
	}
}, wr = (e, t) => {
	if (t.op === "add") {
		if (t.path.length === 0) throw F(t);
		xr(e, t);
		return;
	}
	if (t.path.length === 0) {
		e.state = t.op === "remove" ? void 0 : gr(t.value);
		return;
	}
	let n = On(e.state, t.path, "parent");
	if (n === void 0) throw F(t);
	typeof n.key == "number" ? Sr(n.parent, n.key, t) : Cr(n.parent, n.key, t);
}, Tr = (e) => "doc" in e || e.op === "mount" || e.op === "unmount", Er = /* @__PURE__ */ new Set(), Dr = (e) => {
	Er.has(e) || (Er.add(e), console.warn(`statewire: ignoring unknown op type ${JSON.stringify(e)}`));
}, Or = (e) => e.map((e) => e.slice(1)), kr = (e, t) => {
	let n = [];
	for (let e of t) Tr(e) || (e.op === "replace" || e.op === "add" || e.op === "remove" ? n.push(e) : Dr(e.op));
	let r = Rn({ state: e }, (e) => {
		for (let t of n) wr(e, t);
	});
	return {
		state: r.state.state,
		changedPaths: Or(r.changedPaths)
	};
}, Ar = Symbol("statewire.draftNode"), jr = (e) => /^(0|[1-9]\d*)$/.test(e), Mr = (e, t) => /* @__PURE__ */ Error(`statewire: ${t} at path: ${e.join(".")}`), Nr = (e) => {
	let t = 0;
	for (let n = 0; n < e.length; n += 1) e.codePointAt(n) > 65535 && (n += 1), t += 1;
	return t;
}, Pr = /* @__PURE__ */ new WeakMap(), Fr = (e, t) => {
	let n = Pr.get(e);
	if (n === void 0) {
		let r = (e) => () => {
			throw Mr(t, `cannot ${e} a date in state; assign a new Date`);
		};
		n = new Proxy(e, {
			get: (e, t) => {
				let n = Reflect.get(e, t, e);
				return typeof n == "function" ? typeof t == "string" && t.startsWith("set") ? r(t) : n.bind(e) : n;
			},
			set: r("write to"),
			deleteProperty: r("delete from"),
			defineProperty: r("define a property on"),
			setPrototypeOf: r("set the prototype of"),
			preventExtensions: r("prevent extensions on")
		}), Pr.set(e, n);
	}
	return n;
}, Ir = (e) => {
	let t = 0, n = [], r = (e) => e.copy ?? e.base, i = (n) => {
		if (n.gen === t) return n;
		if (n.gen = t, n.parent === null) return n.copy === null && (n.base = e.snapshot()), n;
		let a = r(i(n.parent))[n.key];
		return a !== r(n) && (n.base = a, n.copy = null), n;
	}, a = (e) => {
		if (i(e), e.copy !== null) return e.copy;
		let t = e.base;
		return e.copy = Array.isArray(t) ? t.slice() : { ...t }, n.push(e), e.parent !== null && (a(e.parent)[e.key] = e.copy), e.copy;
	}, o = (e, t) => Array.isArray(r(e)) ? e.path : [...e.path, t], s = (t, n, s) => {
		let c = r(i(t)), l = Array.isArray(c) && typeof n == "string" && jr(n) ? Number(n) : n, u = Object.hasOwn(c, l) ? c[l] : void 0;
		if (typeof u != "string") throw Mr([...t.path, l], "cannot append to a non-string");
		s !== "" && (a(t)[l] = u + s, e.record({
			op: "add",
			path: [
				...t.path,
				l,
				Nr(u)
			],
			value: s
		}, o(t, l)));
	}, c = (n, l) => {
		let u = n === null ? e.snapshot() : r(n)[l], d = {
			parent: n,
			key: l,
			path: n === null ? [] : [...n.path, l],
			gen: t,
			base: u,
			copy: null,
			children: /* @__PURE__ */ new Map(),
			isArray: Array.isArray(u),
			proxy: null,
			handle: null
		};
		d.handle = { append: (e, t) => s(d, e, t) };
		let f = () => r(i(d)), p = (e, t, n) => {
			let r = d.children.get(e);
			return (r === void 0 || r.isArray !== Array.isArray(n)) && (r = c(d, t), d.children.set(e, r)), r.proxy;
		}, m = (n, r, i) => {
			let s = Object.hasOwn(n, r) ? n[r] : void 0;
			if (s === i) return;
			let c = !Array.isArray(n);
			if (c && Dn(r, d.path[d.path.length - 1])) throw Mr([...d.path, r], `cannot set unsafe key "${r}"`);
			if (i === void 0) {
				if (!c) {
					m(n, r, null);
					return;
				}
				delete a(d)[r], e.record({
					op: "remove",
					path: [...d.path, r]
				}, [...d.path, r]), t++;
				return;
			}
			let l = c ? hr(i, r, [...d.path, r]) : hr(i, void 0, [...d.path, r]);
			a(d)[r] = l, e.record({
				op: "replace",
				path: [...d.path, r],
				value: l
			}, o(d, r)), (typeof s == "object" && s || typeof i == "object" && i) && t++;
		};
		return d.proxy = new Proxy(u, {
			get: (e, t) => {
				if (t === Ar) return d.handle;
				let n = f();
				if (typeof t == "symbol") return n[t];
				let r = n, i = Array.isArray(r) && jr(t) ? Number(t) : t, a = r[i];
				return a instanceof Date ? Fr(a, [...d.path, i]) : jn(a) ? p(t, i, a) : a;
			},
			set: (n, r, i) => {
				if (typeof r == "symbol") return !1;
				let o = f();
				if (Array.isArray(o)) {
					if (r === "length") {
						let n = Number(i);
						if (!Number.isInteger(n) || n < 0 || n > o.length) throw Mr(d.path, `cannot set list length to ${String(i)}`);
						if (n === o.length) return !0;
						let r = a(d);
						for (let t = o.length - 1; t >= n; t--) r.splice(t, 1), e.record({
							op: "remove",
							path: [...d.path, t]
						}, d.path);
						return t++, !0;
					}
					if (!jr(r)) throw Mr(d.path, `cannot set key "${r}" on a list`);
					let n = Number(r);
					if (n > o.length) throw Mr(d.path, `list index ${n} out of range`);
					if (n === o.length) {
						let r = i === void 0 ? null : hr(i, void 0, [...d.path, n]);
						return a(d)[n] = r, e.record({
							op: "add",
							path: [...d.path, n],
							value: r
						}, d.path), t++, !0;
					}
					return m(o, n, i), !0;
				}
				return m(o, r, i), !0;
			},
			deleteProperty: (n, r) => {
				if (typeof r == "symbol") return !1;
				let i = f();
				if (Array.isArray(i)) {
					if (!jr(r) || Number(r) >= i.length) return !0;
					let n = Number(r);
					return a(d).splice(n, 1), e.record({
						op: "remove",
						path: [...d.path, n]
					}, d.path), t++, !0;
				}
				if (!Object.hasOwn(i, r)) return !0;
				if (Dn(r, d.path[d.path.length - 1])) throw Mr([...d.path, r], `cannot remove unsafe key "${r}"`);
				return delete a(d)[r], e.record({
					op: "remove",
					path: [...d.path, r]
				}, [...d.path, r]), t++, !0;
			},
			has: (e, t) => Reflect.has(f(), t),
			...kn(() => f(), "on a state draft")
		}), d;
	}, l = c(null, "");
	return {
		proxy: l.proxy,
		flush: () => {
			if (n.length === 0) return e.snapshot();
			for (let e of n) e.copy !== null && (e.base = e.copy, e.copy = null);
			return n.length = 0, l.base;
		},
		invalidate: () => {
			t++;
		}
	};
}, Lr = "2026-11-20", Rr = "2026-11-01", zr = "2026-11-20", Br = "Statewire-Attacher", Vr = "2026-09-30", Hr = "2026-09-30", Ur = "default", Wr = "Statewire-Protocol", Gr = "Statewire-Version", Kr = /^[A-Za-z*][A-Za-z0-9!#$%&'*+.^_`|~:/-]*$/, I = (e) => {
	throw Error(`statewire: protocol error: ${e}`);
}, qr = (e) => {
	if (typeof e != "string" || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return I("version must be a YYYY-MM-DD date");
	let t = /* @__PURE__ */ new Date(`${e}T00:00:00.000Z`);
	return !Number.isFinite(t.getTime()) || t.toISOString().slice(0, 10) !== e || e.startsWith("0000") ? I("invalid version date") : e;
}, Jr = (e) => {
	let t = qr(e.version), n = e.minVersion === void 0 ? t : qr(e.minVersion);
	return n > t && I("min-version exceeds version"), {
		version: t,
		minVersion: n
	};
}, Yr = (e) => {
	let { version: t, minVersion: n } = Jr(e), r = [...e.adapters ?? []].sort((e, t) => e.newer < t.newer ? -1 : 1), i = n;
	for (let e of r) qr(e.older), qr(e.newer), (e.older !== i || e.newer <= e.older || e.newer > t) && I("adapters must form a contiguous chain within the range"), i = e.newer;
	return r;
}, Xr = (e, t, n) => {
	for (let r of e) if (!(r.newer <= t) && (n = r.commandUp(structuredClone(n)), typeof n?.method != "string" || !Array.isArray(n.params))) throw TypeError("a command adapter must return one command");
	return n;
}, Zr = (e, t) => {
	let n = Jr(t);
	return e >= n.minVersion && e <= n.version;
}, Qr = (e) => {
	let t = String.raw`"(?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\["\\])*"|[A-Za-z*][A-Za-z0-9!#$%&'*+.^_\x60|~:/-]*|\?[01]`, n = e.trim(), r = RegExp(`^(?:${t})`).exec(n);
	if (!r) return I("invalid structured item");
	let i = r[0].startsWith("\""), a = (e) => e.slice(1, -1).replace(/\\(["\\])/g, "$1"), o = i ? a(r[0]) : r[0], s = /* @__PURE__ */ new Map(), c = n.slice(r[0].length);
	for (; c;) {
		let e = RegExp(`^; *([a-z*][a-z0-9_.*-]*)(?:=(${t}))?`).exec(c);
		if (!e) return I("invalid structured parameters");
		let n = e[1], r = e[2];
		s.has(n) && I("duplicate parameter"), r === void 0 || r === "?1" ? s.set(n, !0) : r === "?0" ? s.set(n, !1) : r.startsWith("\"") ? s.set(n, a(r)) : I("parameter must be string or boolean"), c = c.slice(e[0].length);
	}
	return {
		value: o,
		quoted: i,
		params: s
	};
}, $r = (e) => {
	let t = e.get(Gr), n = e.get(Wr);
	if (t === null || n === null) return I("negotiation fields are required");
	let r = Qr(t);
	(!r.quoted || [...r.params.keys()].some((e) => e !== "min-version")) && I("invalid Statewire-Version");
	let i = r.params.get("min-version");
	if (i !== void 0 && typeof i != "string") return I("min-version must be a string");
	let a = Jr({
		version: r.value,
		...i === void 0 ? {} : { minVersion: i }
	});
	if (n.trim() === "*") return {
		wireVersion: a,
		applicationProtocols: "*"
	};
	let o = /* @__PURE__ */ new Set();
	return {
		wireVersion: a,
		applicationProtocols: n.split(",").map((e) => {
			let { value: t, quoted: n, params: r } = Qr(e);
			(n || !Kr.test(t) || t === "*" || o.has(t)) && I("invalid or duplicate protocol name"), o.add(t), [...r.keys()].some((e) => ![
				"version",
				"min-version",
				"optional"
			].includes(e)) && I("unsupported parameter");
			let i = r.get("version"), a = r.get("min-version"), s = r.get("optional") ?? !1;
			return typeof i != "string" || a !== void 0 && typeof a != "string" || typeof s != "boolean" ? I("invalid protocol parameters") : {
				name: t,
				...Jr({
					version: i,
					...a === void 0 ? {} : { minVersion: a }
				}),
				optional: s
			};
		})
	};
}, ei = (e, t, n) => {
	let r = {
		...Jr(t),
		protocols: n.map((e) => ({
			name: e.name,
			...Jr(e)
		}))
	}, i = (e, t) => ({ fin: {
		reason: "protocol-error",
		code: e,
		message: t,
		status: e === "invalid-negotiation" ? 400 : 406,
		...e === "invalid-negotiation" ? {} : { payload: r }
	} }), a;
	try {
		a = $r(e);
	} catch (e) {
		return i("invalid-negotiation", e instanceof Error ? e.message : "invalid negotiation");
	}
	let o = [t.version, a.wireVersion.version].sort()[0];
	if (!Zr(o, t) || !Zr(o, a.wireVersion)) return i("unsupported-version", "Statewire versions do not overlap");
	let s = a.applicationProtocols === "*" ? n.map((e) => ({
		name: e.name,
		version: e.version,
		optional: !1
	})) : a.applicationProtocols, c = new Map(n.map((e) => [e.name, e]));
	if (c.size !== n.length) throw Error("statewire: duplicate registered protocol");
	for (let e of n) {
		let t = /* @__PURE__ */ new Set();
		for (let n of e.subprotocols ?? []) {
			if (!Kr.test(n.name) || n.name.includes("/") || t.has(n.name) || n.record !== void 0 && n.record !== "ephemeral") throw Error("statewire: invalid subprotocol registration");
			t.add(n.name);
		}
	}
	let l = new Map(s.map((e) => [e.name, e])), u = (e) => {
		let t = new Set(e);
		for (let e of t) {
			let n = c.get(e);
			if (!n || !l.has(e)) return;
			for (let e of Object.keys(n.requires ?? {})) t.add(e);
		}
		let n = /* @__PURE__ */ new Map();
		for (let e of t) {
			let r = [
				c.get(e),
				l.get(e),
				...[...t].flatMap((t) => {
					let n = c.get(t).requires?.[e];
					return n ? [n] : [];
				})
			].map(Jr), i = r.map((e) => e.minVersion).sort().at(-1), a = r.map((e) => e.version).sort()[0];
			if (i > a) return;
			n.set(e, a);
		}
		return n;
	}, d = u(new Set(s.filter((e) => !e.optional).map((e) => e.name)));
	if (!d) return i("unsupported-protocol", "required protocol combination is unsupported");
	for (let e of s) e.optional && (d = u(/* @__PURE__ */ new Set([...d.keys(), e.name])) ?? d);
	return {
		version: o,
		protocols: s.flatMap((e) => {
			let t = d.get(e.name);
			return t === void 0 ? [] : [{
				name: e.name,
				version: t
			}, ...(c.get(e.name).subprotocols ?? []).map((n) => ({
				name: `${e.name}/${n.name}`,
				version: t,
				...n.record !== void 0 && { record: n.record }
			}))];
		})
	};
}, ti = (e) => {
	if (typeof e == "object" && e) {
		for (let t of Object.values(e)) ti(t);
		Object.freeze(e);
	}
}, ni = (e) => {
	let t = ir(e);
	if (typeof t != "object" || !t || Array.isArray(t) || t instanceof Date) throw TypeError("statewire: context root must be an object");
	return ti(t), t;
}, ri = (e) => ni(P(e)), ii = (e) => {
	let t = /* @__PURE__ */ new Map();
	return new Proxy({}, { get: (n, r) => {
		if (typeof r != "string") return;
		let i = t.get(r);
		return i === void 0 && (i = (...t) => e(r, t), t.set(r, i)), i;
	} });
}, ai = (e) => {
	switch (e.fate) {
		case "rejected": return e.message || `statewire: command rejected${e.code ? ` (${e.code})` : ""}`;
		case "aborted": return `statewire: command aborted (${e.cause})`;
		case "lost": return `statewire: command lost (${e.cause})`;
		case "failed": return e.message ? `statewire: command failed: ${e.message}` : "statewire: command failed";
		case "crashed": return "statewire: command crashed";
		case "expired": return `statewire: command result expired (${e.cause})`;
	}
}, oi = class extends Error {
	failure;
	constructor(e) {
		super(ai(e)), this.name = "StatewireSendError", this.failure = e;
	}
}, si = () => typeof process > "u" || !1, ci = /* @__PURE__ */ new WeakMap(), L = (e, t) => JSON.stringify([e, t ?? null]), li = (e) => ci.get(e), ui = (e) => {
	let [, t] = gt(0), [n] = gt(() => {
		let n = () => (r.draft && (r.current = r.draft.flush()), r.current), r = {
			current: gr(e()),
			draft: null,
			changed: [[]],
			documents: /* @__PURE__ */ new Map(),
			onOp: null,
			onChange: null,
			onDocuments: null,
			bump: () => t((e) => e + 1),
			ctl: {
				apply: (e) => {
					let t = e.map((e) => {
						if (e.op === "remove") return e;
						let t = e.path.at(-1), n = typeof t == "string" ? t : void 0;
						return {
							...e,
							value: hr(e.value, n, e.path)
						};
					}), i = kr(n(), t);
					if (r.current = i.state, r.draft?.invalidate(), r.changed.push(...i.changedPaths), r.onOp) for (let e of t) r.onOp(e);
					r.bump(), r.onChange?.();
				},
				snapshot: n
			},
			host: {
				snapshot: n,
				setOnOp: (e) => {
					r.onOp = e;
				},
				setOnChange: (e) => {
					r.onChange = e;
				},
				takeChanged: () => {
					let e = r.changed;
					return r.changed = [], e;
				},
				mount: (e, t, n) => {
					let i = n?.key, a = n?.main ?? i === void 0;
					if (a) {
						for (let [t, n] of r.documents) if (n.protocol === e && n.main && t !== L(e, i)) throw Error(`statewire: ${e} already has a main document`);
					}
					r.documents.set(L(e, i), {
						protocol: e,
						key: i === void 0 ? null : [...i],
						main: a,
						value: hr(t)
					}), r.onDocuments?.();
				},
				unmount: (e, t) => {
					if (!r.documents.delete(L(e, t))) throw Error("statewire: document is not mounted");
					r.onDocuments?.();
				},
				documents: () => r.documents,
				setOnDocuments: (e) => {
					r.onDocuments = e;
				}
			}
		};
		return r;
	}), r = n.ctl.snapshot();
	return typeof r == "object" && r && (n.draft ??= Ir({
		snapshot: () => n.current,
		record: (e, t) => {
			n.changed.push(t), n.onOp?.(e), n.bump(), n.onChange?.();
		}
	}), ci.set(n.draft.proxy, n.host), r = n.draft.proxy), [r, n.ctl];
}, di = /* @__PURE__ */ new WeakMap(), fi = (e) => di.get(e), pi = 5e3, mi = null, hi = (e) => {
	for (let t of e) try {
		t();
	} catch (e) {
		console.error("statewire: afterBroadcast callback failed", e);
	}
}, gi = (e) => hi(e.after.splice(0).map(({ dropped: e }) => e)), _i = (e, t) => {
	let n = t.after.splice(0).map(({ released: e }) => e);
	n.length > 0 && (e.release ?? hi)(n);
}, vi = Object.freeze({
	get clientId() {
		throw Error("statewire: in-process dispatch has no client id");
	},
	auth: void 0,
	claims: void 0,
	isConnected: !0
}), yi = (e) => (!(e instanceof oi) && !(e instanceof A) && console.error("statewire command failed", e), e instanceof oi ? e : e instanceof A ? new oi({
	fate: "rejected",
	cause: "server",
	message: e.message,
	...e.code !== void 0 && { code: e.code },
	...e.payload !== void 0 && { payload: e.payload }
}) : new oi({
	fate: "failed",
	cause: "server",
	message: "the command failed"
})), bi = (e, t) => {
	t.applied || (t.applied = !0, e.listener?.onApplied(t), e.listener?.onCovered?.(t), t.origin?.onApplied?.());
}, xi = (e, t, n, r) => {
	if (t.settled) return;
	let i;
	if (r.type === "resolved" && r.value !== void 0) try {
		i = hr(r.value);
	} catch (r) {
		xi(e, t, n, {
			type: "rejected",
			error: r
		});
		return;
	}
	if (t.settled = !0, e.active.delete(t), r.type === "resolved") {
		bi(e, t);
		let r = i === void 0 ? { type: "accepted" } : {
			type: "accepted",
			payload: i
		};
		e.listener?.onSettle(t, r), t.origin?.onSettle?.(r), n.resolve(r.payload), _i(e, t);
	} else {
		gi(t), e.listener?.onCovered?.(t);
		let i = yi(r.error), a = {
			type: "rejected",
			error: i
		};
		e.listener?.onSettle(t, a), t.origin?.onSettle?.(a), n.reject(i);
	}
}, Si = (e) => {
	for (let [t, n] of e.active) {
		t.settled = !0, gi(t), t.controller.abort();
		let r = new oi({
			fate: "crashed",
			cause: "server"
		}), i = {
			type: "rejected",
			error: r
		};
		e.listener?.onSettle(t, i), t.origin?.onSettle?.(i), n.reject(r);
	}
	e.active.clear();
}, Ci = (e) => typeof e == "object" && !!e && typeof e.then == "function", wi = (e, t) => {
	if (!Object.prototype.propertyIsEnumerable.call(e, t)) return;
	let n = e[t];
	return typeof n == "function" ? n : void 0;
}, Ti = (e, t) => {
	let n = wi(e.handlers, t.method);
	if (n === void 0) {
		let e = new oi({
			fate: "rejected",
			cause: "server",
			code: "unknown-command"
		});
		t.origin?.onSettle?.({
			type: "rejected",
			error: e
		}), t.reject(e);
		return;
	}
	let r = {
		method: t.method,
		params: t.params,
		ts: t.ts,
		seq: ++e.seq,
		applied: !1,
		controller: new AbortController(),
		settled: !1,
		after: [],
		...t.origin !== void 0 && { origin: t.origin },
		...t.origin?.clientId !== void 0 && { clientId: t.origin.clientId }
	};
	e.active.set(r, t), e.listener?.onStart(r), e.listener?.onPosted?.(r);
	let i = t.origin?.attach, a = t.origin === void 0 ? t.version : t.origin.version, o = {
		caller: t.origin?.caller ?? vi,
		context: t.context ?? t.origin?.context ?? Object.freeze({}),
		get version() {
			if (a === void 0) throw Error("statewire: in-process dispatch has no version");
			return a;
		},
		get attach() {
			if (i === void 0) throw Error("statewire: in-process dispatch has no attach");
			return i;
		},
		signal: r.controller.signal,
		applied: () => {
			r.settled || bi(e, r);
		}
	}, s = mi;
	mi = r;
	try {
		let i = n.call(o, ...t.params);
		mi = s, Ci(i) ? (i.then((n) => xi(e, r, t, {
			type: "resolved",
			value: n
		}), (n) => xi(e, r, t, {
			type: "rejected",
			error: n
		})), queueMicrotask(() => _i(e, r))) : xi(e, r, t, {
			type: "resolved",
			value: i
		});
	} catch (n) {
		mi = s, xi(e, r, t, {
			type: "rejected",
			error: n
		});
	}
}, Ei = (e) => {
	if (e.running || !e.handlers) Di(e);
	else {
		e.running = !0;
		try {
			for (; e.handlers;) {
				let t = e.queue.shift();
				if (!t) break;
				Ti(e, t);
			}
		} finally {
			e.running = !1;
		}
	}
}, Di = (e) => {
	si() && e.stallTimer === null && e.queue.length !== 0 && (e.handlers || (e.stallTimer = setTimeout(() => {
		e.stallTimer = null, e.handlers === null && e.queue.length > 0 && !e.unmounted && console.warn(`statewire: ${e.queue.length} buffered command(s) waiting over ${pi}ms — did the host forget to arm useStatewireCommands?`);
	}, pi)));
}, Oi = (e, t) => {
	let [n] = gt(() => {
		let e = {
			context: void 0,
			version: void 0,
			handlers: null,
			queue: [],
			active: /* @__PURE__ */ new Map(),
			running: !1,
			listener: null,
			seq: 0,
			unmounted: !1,
			stallTimer: null,
			release: null
		}, t = ii((t, n) => new Promise((r, i) => {
			e.unmounted ? i(/* @__PURE__ */ Error("statewire: commands called after unmount")) : (e.queue.push({
				context: ri(e.context?.() ?? {}),
				version: e.version,
				method: t,
				params: n,
				ts: Date.now(),
				resolve: r,
				reject: i
			}), Ei(e));
		}));
		return di.set(t, {
			abort: () => Si(e),
			idle: () => e.queue.length === 0 && e.active.size === 0,
			setRelease: (t) => {
				e.release = t;
			},
			setListener: (t) => {
				e.listener = t;
			},
			methods: () => {
				let t = e.handlers;
				return t ? Object.keys(t).filter((e) => wi(t, e) !== void 0) : [];
			},
			submit: (t) => new Promise((n, r) => {
				e.unmounted ? r(/* @__PURE__ */ Error("statewire: commands called after unmount")) : (e.queue.push({
					method: t.method,
					params: t.params,
					ts: Date.now(),
					resolve: n,
					reject: r,
					origin: t
				}), Ei(e));
			})
		}), {
			cell: e,
			proxy: t
		};
	});
	return n.cell.context = t?.context, n.cell.version = t?.version, k(() => {
		let { cell: e } = n;
		return e.unmounted = !1, () => {
			e.unmounted = !0, e.handlers = null, e.stallTimer !== null && (clearTimeout(e.stallTimer), e.stallTimer = null), queueMicrotask(() => {
				if (!e.unmounted) return;
				Si(e);
				let t = e.queue;
				e.queue = [];
				for (let e of t) e.reject(/* @__PURE__ */ Error("statewire: unmounted"));
			});
		};
	}, [n]), k(() => {
		if (e) {
			for (let t of Object.keys(e)) if (t.startsWith("statewire/")) throw Error(`statewire: cannot register "${t}": the "statewire/" method namespace is reserved`);
		}
		n.cell.handlers = e || null, Ei(n.cell);
	}), n.proxy;
}, ki = Symbol.for("statewire.any"), Ai = (e) => Array.isArray(e) ? "array" : En(e) ? "object" : "other", ji = /* @__PURE__ */ new WeakSet(), Mi = (e) => typeof e == "object" && !!e && ji.has(e), Ni = (e) => {
	if (e === "keep" || e === null) return e;
	if (En(e)) {
		let t = Object.keys(e), n = t[0], r = n === void 0 ? void 0 : e[n];
		if (t.length === 1 && (n === "pick" || n === "omit") && Array.isArray(r) && r.every((e) => typeof e == "string")) return Object.freeze({ [n]: Object.freeze([...r]) });
	}
	throw TypeError(`statewire: a filter rule returned an invalid instruction: ${String(e)}`);
}, Pi = (e, t) => {
	if (e === t) return !0;
	if (e === null || t === null || e === "keep" || t === "keep") return !1;
	let [n, r] = ["pick" in e ? e.pick : null, "pick" in t ? t.pick : null];
	if (n === null != (r === null)) return !1;
	let i = new Set(n ?? ("omit" in e ? e.omit : [])), a = new Set(r ?? ("omit" in t ? t.omit : []));
	return i.size === a.size && [...i].every((e) => a.has(e));
}, Fi = (e, t) => e === "keep" || e !== null && ("pick" in e ? e.pick.includes(t) : !e.omit.includes(t)), Ii = (e, t, n) => {
	let r = [];
	for (let [i, a] of e) {
		if (a === i.path.length) continue;
		let e = i.path[a];
		(e === ki ? n === "array" && typeof t == "number" || n === "object" && typeof t == "string" : n === "object" && t === e) && r.push([i, a + 1]);
	}
	return r;
}, Li = (e) => e.find(([e, t]) => t === e.path.length)?.[0].rule, Ri = (e, t, n, r, i) => {
	let a = {
		states: e,
		instr: void 0,
		kind: Ai(t),
		children: /* @__PURE__ */ new Map(),
		parent: n,
		key: r
	}, o = t, s = Li(e);
	if (s !== void 0) {
		let e = i ?? Ni(s(t));
		if (a.instr = e, e === null) return {
			value: null,
			node: a
		};
		if (e !== "keep") {
			if (!En(t)) throw TypeError("statewire: pick and omit apply to plain objects only");
			o = Object.fromEntries(Object.entries(t).filter(([t]) => Fi(e, t)));
		}
	}
	let c = Ai(o);
	if (c === "other" || e.every(([e, t]) => t === e.path.length)) return {
		value: o,
		node: a
	};
	let l = c === "array" ? [...o] : { ...o };
	for (let t of Object.keys(l)) {
		let n = c === "array" ? Number(t) : t, r = Ii(e, n, c);
		if (r.length === 0) continue;
		let i = Ri(r, l[n], a, n);
		l[n] = i.value, a.children.set(n, i.node);
	}
	return {
		value: l,
		node: a
	};
}, zi = (e) => e.entries.map((e) => [e, 0]), Bi = (e, t) => Ri(zi(e), t, null, void 0).value, Vi = (e, t, n) => {
	let r = [...e.children].filter(([e]) => typeof e == "number" && e >= t);
	for (let [t] of r) e.children.delete(t);
	for (let [t, i] of r) i.key = t + n, e.children.set(i.key, i);
}, Hi = (e) => {
	let t = 0;
	for (let n = e.parent; n !== null; n = n.parent) t++;
	return t;
}, Ui = (e, t) => {
	let n = e;
	for (let e of t) {
		if (typeof n != "object" || !n || !Object.hasOwn(n, e)) throw Error("statewire: filter cache is out of sync with the state");
		n = n[e];
	}
	return n;
}, Wi = (e) => {
	let t = zi(e), n = null, r = (e) => {
		let t = e;
		for (; t.parent !== null;) {
			if (t.parent.children.get(t.key) !== t) return !1;
			t = t.parent;
		}
		return t === n;
	}, i = (e) => {
		let t = [];
		for (let n = e; n.parent !== null; n = n.parent) t.push(n.key);
		return t.reverse();
	};
	return {
		snapshot: (e) => {
			let r = Ri(t, e, null, void 0);
			return n = r.node, r.value;
		},
		ops: (e, a) => {
			if (n === null) throw Error("statewire: filter group has no snapshot");
			let o = [], s = /* @__PURE__ */ new Set();
			for (let r of e) {
				if (r.path.length === 0) {
					if (r.op !== "replace") throw Error(`statewire: cannot filter a root ${r.op}`);
					let e = Ri(t, r.value, null, void 0);
					n = e.node, o.push({
						op: {
							...r,
							value: e.value
						},
						owners: []
					});
					continue;
				}
				let e = n, i = [], a = !1, c = !1, l = r.path.length - 1;
				for (let t = 0; t <= l; t++) {
					if (e.instr !== void 0 && (i.push(e), s.add(e), !Fi(e.instr, r.path[t]))) {
						a = !0;
						break;
					}
					if (t === l) break;
					let n = e.children.get(r.path[t]);
					if (n === void 0) {
						c = !0;
						break;
					}
					e = n;
				}
				if (a) continue;
				if (c) {
					o.push({
						op: r,
						owners: i
					});
					continue;
				}
				let u = r.path[l];
				if (r.op === "add" && e.kind !== "array") {
					o.push({
						op: r,
						owners: i
					});
					continue;
				}
				if (r.op === "remove") {
					e.children.delete(u), e.kind === "array" && Vi(e, u + 1, -1), o.push({
						op: r,
						owners: i
					});
					continue;
				}
				r.op === "add" && Vi(e, u, 1);
				let d = Ii(e.states, u, e.kind);
				if (d.length === 0) {
					o.push({
						op: r,
						owners: i
					});
					continue;
				}
				let f = r.op === "replace" ? e.children.get(u) : void 0, p = Ri(d, r.value, e, u);
				e.children.set(u, p.node), (f?.instr !== null || p.node.instr !== null) && o.push({
					op: {
						...r,
						value: p.value
					},
					owners: i
				});
			}
			let c = o;
			for (let e of [...s].sort((e, t) => Hi(e) - Hi(t))) {
				if (!r(e)) continue;
				let t = i(e), o = Ui(a, t), s = Ni(Li(e.states)(o));
				if (Pi(s, e.instr)) continue;
				c = c.filter((t) => !t.owners.includes(e));
				let l = Ri(e.states, o, e.parent, e.key, s);
				e.parent === null ? n = l.node : e.parent.children.set(e.key, l.node), c.push({
					op: {
						op: "replace",
						path: t,
						value: l.value
					},
					owners: []
				});
			}
			return c.map((e) => e.op);
		}
	};
}, Gi = Symbol.for("statewire.credential"), Ki = (e, t = {}) => {
	let n = t.expiresAt, r = n == null ? null : n instanceof Date ? n.getTime() : n;
	if (r !== null && !Number.isFinite(r)) throw TypeError("statewire: expiresAt must be a finite epoch ms");
	return Object.freeze({
		[Gi]: !0,
		identity: e,
		expiresAt: r,
		claims: t.claims
	});
}, qi = async (e, t) => {
	if (e === void 0) return {
		auth: void 0,
		expiresAt: null,
		claims: void 0
	};
	let n = await e(t), r = typeof n == "object" && n && Gi in n ? n : null, i = r === null ? n : r.identity;
	if (typeof i != "string" || i === "") throw TypeError("statewire: authorize must return the caller's identity as a non-empty string, or credential(identity)");
	return r === null ? {
		auth: i,
		expiresAt: null,
		claims: void 0
	} : {
		auth: i,
		expiresAt: r.expiresAt,
		claims: r.claims
	};
}, Ji = /^(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?$/, Yi = /^[a-z][a-z0-9+.-]*:\/\/(\[[0-9a-f:.]+\]|[a-z0-9_.-]+)(?::(0|[1-9][0-9]{0,4}))?$/, Xi = /^(http:\/\/.*:80|https:\/\/.*:443)$/, Zi = (e) => {
	try {
		return new URL(`http://${e}`).hostname === e;
	} catch {
		return !1;
	}
}, Qi = (e) => {
	if (typeof e != "string") return !1;
	let t = Yi.exec(e);
	return t === null || Number(t[2] ?? 0) > 65535 || Xi.test(e) ? !1 : !t[1].startsWith("[") || Zi(t[1]);
}, $i = "origin can't be checked: the adapter passed no upgrade headers", ea = (e) => {
	if (e === void 0) return [];
	if (e === "*" || typeof e == "function") return e;
	if (!Array.isArray(e)) throw TypeError("allowedOrigins must be \"*\", a list of origins, or a predicate");
	for (let t of e) if (!Qi(t)) throw TypeError(`allowedOrigins holds ${JSON.stringify(t)}: list exact origins like "https://app.example.com" or "http://localhost:5173" (lower case, no path, no trailing slash)`);
	return [...e];
}, ta = (e, t) => {
	if (t === void 0) return !1;
	let n;
	try {
		n = new URL(e);
	} catch {
		return !1;
	}
	if (n.protocol !== "https:" && n.protocol !== "http:") return !1;
	let r = t.toLowerCase();
	return Ji.test(n.host) ? Ji.test(r) : n.protocol === "https:" && n.host === r;
}, na = (e, t) => {
	if (e === "*") return null;
	let n = t.origin;
	if (n === void 0) {
		let e = t["sec-fetch-site"];
		return e === "cross-site" || e === "same-site" ? "a cross-origin browser request must carry an Origin" : null;
	}
	return ta(n, t.host) || (typeof e == "function" ? e(n) : e.includes(n)) ? null : `origin ${n} is not allowed; add it to allowedOrigins`;
}, ra = (e) => {
	if (typeof MessageChannel < "u") {
		let t = null, n;
		return () => {
			if (!t) {
				let r = new MessageChannel();
				r.port1.onmessage = () => {
					t?.unref?.(), e();
				}, t = r.port1, n = r.port2;
			}
			t.ref?.(), n.postMessage(null);
		};
	}
	return () => setTimeout(e, 0);
}, ia = ["authorization"], aa = (e) => {
	let t = e ?? ia;
	for (let e of t) if (typeof e != "string" || e === "") throw TypeError("clientHeaderNames must be non-empty strings");
	return new Set(t.map((e) => e.toLowerCase()));
}, oa = (e, t, n) => Object.fromEntries(Object.entries(e).filter(([e]) => t.has(e) === n)), sa = (e, t, n = t) => ({
	httpHeaders: oa(t, e, !1),
	clientHeaders: oa(n, e, !0)
}), ca = "Statewire-Client-Id", la = "Statewire-Lease", ua = new TextEncoder(), da = ua.encode("data: {\"fin\":{\"reason\":\"reconnect\",\"code\":\"client-fell-behind\"}}\n\n"), fa = async (e) => {
	let t = e.headers.get("content-length");
	if (t !== null && Number(t) > 8388608) return await e.body?.cancel("frame body too large").catch(() => {}), null;
	if (e.body === null) return "";
	let n = e.body.getReader(), r = [], i = 0;
	for (;;) {
		let { done: e, value: t } = await n.read();
		if (e) break;
		if (i += t.length, i > 8388608) return await n.cancel("frame body too large").catch(() => {}), null;
		r.push(t);
	}
	let a = new Uint8Array(i), o = 0;
	for (let e of r) a.set(e, o), o += e.length;
	return new TextDecoder().decode(a);
}, pa = (e) => e === "" ? "id must be non-empty" : e.length > 256 ? "id must be at most 256 characters" : Oa.test(e) ? null : "id must contain only [A-Za-z0-9._~-]", ma = (e) => {
	let t = e.headers.get(ca);
	if (t === null) return { response: Response.json({ detail: `missing ${ca} header` }, { status: 400 }) };
	let n = pa(t);
	return n === null ? { clientId: t } : { response: Response.json({ detail: `invalid ${ca}: ${n}` }, { status: 400 }) };
}, ha = (e) => Object.fromEntries(e.headers), ga = async (e, t) => {
	let n = na(e.allowedOrigins, t);
	if (n !== null) return { refused: Response.json({ detail: n }, { status: 403 }) };
	try {
		return await qi(e.authorize, sa(e.clientHeaderNames, t));
	} catch (e) {
		if (e instanceof Response) return { refused: e };
		throw e;
	}
}, _a = () => Response.json({ detail: Pa }, { status: 503 }), va = (e, t, n) => Aa(e.clients.get(t), n) ? Response.json({ detail: ka }, { status: 403 }) : null, ya = () => {
	let e = crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(16));
	return btoa(String.fromCharCode(...e)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}, ba = (e, t, n, r, i, a) => {
	let o, s = null, c = !0, l = !1, u = new ReadableStream({
		start: (e) => {
			o = e;
		},
		cancel: () => {
			c = !1, s?.close();
		}
	}, { highWaterMark: e.streamQueueSize }), d = Rs(e, t, {
		send: (e) => {
			if (!c) return;
			if (l && o.desiredSize !== null && o.desiredSize <= 0) {
				c = !1;
				try {
					o.enqueue(da), o.close();
				} catch {}
				s?.close();
				return;
			}
			let t = e === "{}" ? ": ping\n\n" : `data: ${e}\n\n`;
			try {
				o.enqueue(ua.encode(t));
			} catch {
				c = !1, s?.close();
			}
		},
		close: () => {
			if (c) {
				c = !1;
				try {
					o.close();
				} catch {
					return;
				}
			}
		}
	}, !1, n.auth, r, a, n.expiresAt, {
		attacher: i,
		retire: !0,
		claims: n.claims
	});
	return s = d?.connection ?? null, c || s?.close(), {
		body: u,
		registration: d,
		activateBackpressure: () => {
			l = !0;
		}
	};
}, xa = (e, t) => (e.activateBackpressure(), new Response(e.body, {
	status: 200,
	headers: {
		"Content-Type": "text/event-stream",
		...t !== null && { [la]: t }
	}
})), Sa = async (e, t) => {
	let n = await ga(e, ha(t));
	if ("refused" in n) return n.refused;
	let r = Po(e, t.headers), i = ma(t);
	if ("response" in i) return i.response;
	await Xo(e, i.clientId);
	let a = va(e, i.clientId, n.auth);
	if (a !== null) return a;
	let o = ei(t.headers, e.wireVersion, [e.protocol]), s = "fin" in o ? null : io(o, t.headers);
	if (ro(e, ao(e, i.clientId, s).length)) return _a();
	if ("fin" in o) return Response.json(o, { status: o.fin.status });
	if (!Is(e, i.clientId, n.auth)) return Response.json({ detail: ja }, { status: 503 });
	let c = ba(e, i.clientId, n, o, s), l = c.registration === null ? null : ya();
	return c.registration !== null && (c.registration.conn.lease = l, c.registration.conn.credentialKey = r), xa(c, l);
}, Ca = async (e, t) => {
	let n = ma(t);
	if ("response" in n) return n.response;
	let r = await ga(e, ha(t));
	if ("refused" in r) return await t.body?.cancel("unauthorized").catch(() => {}), r.refused;
	let i = await fa(t);
	if (i === null) return Response.json({ detail: "frame body too large" }, { status: 413 });
	let a;
	try {
		a = i.trim() ? JSON.parse(i) : null;
	} catch {
		return Response.json({ detail: "body must be JSON" }, { status: 400 });
	}
	let o;
	try {
		o = a === null && !i.trim() ? { cmd: [] } : Ha(a, !0);
	} catch (e) {
		let t = e instanceof Error && e.name === "StatewireViolation" ? e.message : "malformed frame";
		return Response.json({ detail: t }, { status: 400 });
	}
	let s = Po(e, t.headers);
	await Xo(e, n.clientId);
	let c = va(e, n.clientId, r.auth);
	if (c !== null) return c;
	let l = ei(t.headers, e.wireVersion, [e.protocol]), u = "fin" in l ? null : io(l, t.headers);
	if (ro(e, ao(e, n.clientId, u).length)) return _a();
	if ("fin" in l) return Response.json(l, { status: l.fin.status });
	if (!Is(e, n.clientId, r.auth)) return Response.json({ detail: ja }, { status: 503 });
	let d;
	try {
		d = ba(e, n.clientId, r, l, u, o);
	} catch (e) {
		if (!(e instanceof Error) || e.name !== "StatewireViolation") throw e;
		return Response.json({ fin: {
			reason: "protocol-error",
			message: e.message
		} }, { status: 400 });
	}
	if (d.registration === null) return xa(d, null);
	let f = ya();
	return d.registration.conn.lease = f, d.registration.conn.credentialKey = s, xa(d, f);
}, wa = async (e, t) => t.method === "GET" ? Sa(e, t) : t.method === "POST" ? Ca(e, t) : new Response(null, {
	status: 405,
	headers: { Allow: "GET, POST" }
}), Ta = (e, t, n) => {
	Uo(e);
	for (let r of [...e.conns]) r.clientId === t && (V(e, r, JSON.stringify({ fin: n })), B(e, r));
}, Ea = (e, t, n) => (Ta(e, t, {
	reason: "protocol-error",
	message: n
}), Response.json({ error: n }, { status: 400 })), Da = async (e, t) => {
	let n = t.headers.get(la), r = n === null ? void 0 : [...e.conns].find((e) => e.open && e.lease === n);
	if (e.disposed || e.finished !== null || r === void 0 || H(e, r)) return Response.json({ error: "stale-lease" }, { status: 423 });
	let i = r.clientId, a = await fa(t);
	if (!r.open || e.disposed || e.finished !== null || H(e, r)) return Response.json({ error: "stale-lease" }, { status: 423 });
	if (a === null) return Response.json({ error: "frame body too large" }, { status: 413 });
	let o = Do(r.selection) ? await Io(e, r, ha(t)) : null;
	if (o !== null && "fin" in o) return r.open && (r.lease = null, Lo(e, r, o)), Response.json({ error: o.fin.code ?? o.fin.reason }, { status: o.fin.status });
	if (!r.open || e.disposed || e.finished !== null || H(e, r)) return Response.json({ error: "stale-lease" }, { status: 423 });
	let s = o?.syn, c;
	try {
		c = o !== null && (a.trim() === "" || a.trim() === "{}") ? null : Ua(a);
	} catch (t) {
		return Ea(e, i, t instanceof Error && t.name === "StatewireViolation" ? t.message : "malformed frame");
	}
	if (c === null) return Response.json({ syn: s });
	let l;
	try {
		l = gs(e, r, c);
	} catch (t) {
		if (!(t instanceof Error) || t.name !== "StatewireViolation") throw t;
		return Ea(e, i, t.message);
	}
	if (l.type === "expired") return Response.json({ error: "stale-lease" }, { status: 423 });
	if (l.type === "refused") {
		let e = l.syn.syn.retry, t = s === void 0 ? l.syn : { syn: {
			...l.syn.syn,
			...s
		} };
		return Response.json(t, {
			status: e === void 0 ? 409 : 429,
			...e !== void 0 && { headers: { "Retry-After": String(Math.ceil(e / 1e3)) } }
		});
	}
	return Response.json(s === void 0 ? {} : { syn: s });
}, Oa = /^[A-Za-z0-9._~-]{1,256}$/, ka = "client id is bound to another principal", Aa = (e, t) => e?.principal !== void 0 && e.principal !== t, ja = "client record limit reached", Ma = JSON.stringify({ fin: {
	reason: "reconnect",
	code: "overloaded",
	message: ja
} }), Na = 36e5, Pa = "stream subscriber limit reached", Fa = 123, Ia = (e) => {
	if (e === void 0) return;
	let t = 0, n = 0;
	for (let r of e) {
		let e = r.codePointAt(0), i = e < 128 ? 1 : e < 2048 ? 2 : e < 65536 ? 3 : 4;
		if (t + i > Fa) break;
		t += i, n += r.length;
	}
	return e.slice(0, n);
}, R = (e) => {
	throw Object.assign(Error(e), { name: "StatewireViolation" });
}, La = (e) => e instanceof Error && e.name === "StatewireViolation" ? e.message : null, Ra = {
	version: Lr,
	minVersion: Vr
}, za = (e) => e.version >= Rr, Ba = new TextEncoder(), Va = (e) => {
	let t = [e], n = [0], r = 1;
	for (; t.length > 0;) {
		let e = t.pop(), i = n.pop();
		if (typeof e != "object" || !e) continue;
		i >= 248 && R("frame nested too deeply");
		let a = Array.isArray(e) ? e : Object.values(e);
		r += a.length, r > 1048576 && R("frame holds too many values");
		for (let e of a) typeof e == "object" && e && (t.push(e), n.push(i + 1));
	}
}, Ha = (e, t = !1) => {
	if (!Tn(e)) return R("malformed frame");
	Va(e);
	let n = Object.keys(e);
	if (n.length === 0) return R("malformed frame");
	let r = n.filter((e) => e !== "cmd" && e !== "ctx" && (!t || e !== "res")).sort();
	if (r.length > 0) return R(`unknown frame key: '${r[0]}'`);
	let i = e.cmd ?? [];
	if (!Array.isArray(i)) return R("malformed frame");
	if (Object.hasOwn(e, "cmd") && i.length === 0) return R("empty lane");
	if (i.length > 256) return R("too many commands");
	let a = /* @__PURE__ */ new Map(), o = [];
	for (let e of i) {
		if (!Tn(e)) return R("malformed statement");
		let t = e.seq, n = e.method, r = e.protocol;
		if (typeof t != "number" || !Number.isInteger(t) || t < 1 || typeof n != "string" || typeof r != "string" || !("params" in e)) return R("malformed statement");
		let i = a.get(r);
		if (i !== void 0 && t !== i + 1) return R("malformed frame");
		a.set(r, t), o.push({
			protocol: r,
			seq: t,
			method: n,
			params: e.params,
			...e.meta !== void 0 && { meta: e.meta }
		});
	}
	let s = e.ctx, c = [];
	if (s !== void 0) {
		if (!Array.isArray(s) || s.length === 0) return R("empty context lane");
		let e = /* @__PURE__ */ new Set();
		for (let t of s) {
			if (!Tn(t) || typeof t.protocol != "string" || !Object.hasOwn(t, "value") || Object.keys(t).some((e) => ![
				"protocol",
				"value",
				"meta"
			].includes(e))) return R("malformed context");
			let n = t.protocol;
			if (e.has(n)) return R("duplicate context protocol");
			if (e.add(n), Ba.encode(JSON.stringify(t)).byteLength > 65536) return R("context entry too large");
			try {
				c.push({
					protocol: n,
					value: ni({
						value: t.value,
						...t.meta !== void 0 && { meta: t.meta }
					})
				});
			} catch (e) {
				return R(e instanceof Error ? e.message : "invalid context");
			}
		}
	}
	let l = e.res, u = [];
	if (l !== void 0) {
		if (!Array.isArray(l) || l.length === 0) return R("empty results cursor");
		let e = /* @__PURE__ */ new Set();
		for (let t of l) {
			if (!Tn(t) || typeof t.protocol != "string" || typeof t.seq != "number" || !Number.isSafeInteger(t.seq) || t.seq < 0 || Object.keys(t).length !== 2 || e.has(t.protocol)) return R("malformed results cursor");
			e.add(t.protocol), u.push({
				protocol: t.protocol,
				seq: t.seq
			});
		}
	}
	return o.length === 0 && c.length === 0 && u.length === 0 ? R("empty frame") : {
		cmd: o,
		...c.length > 0 && { ctx: c },
		...u.length > 0 && { res: u }
	};
}, Ua = (e) => {
	let t;
	try {
		t = JSON.parse(e);
	} catch {
		return R("malformed frame");
	}
	return Ha(t);
}, Wa = (e) => e.length > 8388608 || Ba.encode(e).byteLength > 8388608, Ga = (e) => {
	if (e === void 0) return {};
	let { value: t, meta: n } = P(e);
	return {
		payload: t,
		...n !== void 0 && { meta: n }
	};
}, Ka = (e, t) => {
	let n = {
		protocol: e.protocol,
		seq: e.seq
	};
	if (t.type === "accepted") return {
		...n,
		type: "result",
		...Ga(t.payload)
	};
	let r = t.error instanceof oi ? t.error.failure : null;
	switch (r?.fate) {
		case "crashed": return {
			...n,
			type: "crashed"
		};
		case "failed": return {
			...n,
			type: "failed",
			...r.message !== void 0 && { message: r.message }
		};
		case "rejected": {
			let t = r.code === "unknown-command" ? `unknown method: '${e.method}'` : r.message;
			return {
				...n,
				type: "rejected",
				...r.code !== void 0 && { code: r.code },
				...t !== void 0 && { message: t },
				...Ga(r.payload)
			};
		}
		default: return console.error("statewire command failed", t.error), {
			...n,
			type: "failed",
			message: "the command failed"
		};
	}
}, qa = (e) => {
	let t;
	try {
		t = JSON.parse(e);
	} catch {
		return R("malformed frame");
	}
	if (!Tn(t)) return R("malformed frame");
	let { headers: n, ...r } = t;
	return n !== void 0 && (!Tn(n) || Object.values(n).some((e) => typeof e != "string")) ? R("malformed headers") : {
		headers: n,
		lanes: r
	};
}, Ja = (e) => {
	let { headers: t, lanes: n } = qa(e);
	if (t === void 0) throw new Response(null, { status: 401 });
	return {
		headers: t,
		frame: Object.keys(n).length ? Ha(n, !0) : { cmd: [] }
	};
}, Ya = (e, t) => {
	if (!t) return {
		headers: void 0,
		frame: Ua(e)
	};
	let { headers: n, lanes: r } = qa(e);
	return {
		headers: n,
		frame: n !== void 0 && Object.keys(r).length === 0 ? { cmd: [] } : Ha(r)
	};
}, z = (e) => {
	e.flushScheduled || e.disposed || (e.flushScheduled = !0, e.post());
}, Xa = (e) => {
	e.viewsDirty = !0, z(e);
}, Za = (e, t) => {
	if (t.op === "replace" || t.op === "add") {
		let { value: n, meta: r } = P(t.value);
		e.pendingOps.push({
			...t,
			value: n,
			...r !== void 0 && { meta: r }
		});
	} else e.pendingOps.push(t);
	z(e);
}, Qa = (e, t) => {
	if (t === e.current) return;
	e.current = t;
	let n = typeof t.state == "object" && t.state !== null ? li(t.state) : void 0, r = fi(t.commands);
	if (!n || !r?.submit) throw Error("StatewireSocketHost requires a statewire/host transport (useStatewireState with object state, useStatewireCommands)");
	n !== e.stateHost && (e.stateHost?.setOnOp(null), e.stateHost?.setOnDocuments(null), e.stateHost = n, e.stateHost.setOnOp((t) => Za(e, t)), e.stateHost.setOnDocuments(() => Xa(e))), r !== e.commandsHost && (e.commandsHost?.setRelease?.(null), r.setRelease?.((t) => {
		e.released.push(...t), z(e);
	})), e.commandsHost = r;
}, B = (e, t, n, r) => {
	if (t.open) {
		t.open = !1, e.conns.delete(t), ho(e, t.mainGroup), t.mainGroup = null;
		for (let n of t.view.values()) ho(e, n.group);
		t.view.clear(), t.expiryTimer !== null && (clearTimeout(t.expiryTimer), t.expiryTimer = null);
		try {
			t.socket.close(n, Ia(r));
		} catch {}
		e.current?.detached?.(t.attach), e.conns.size === 0 && e.heartbeatTimer !== null && (clearInterval(e.heartbeatTimer), e.heartbeatTimer = null);
	}
}, V = (e, t, n) => {
	if (t.open) {
		t.lastSentAt = Date.now();
		try {
			t.socket.send(n);
		} catch {
			B(e, t);
		}
	}
}, $a = (e) => e === void 0 || e !== null && (!Number.isFinite(e) || Date.now() >= e), eo = JSON.stringify({ fin: {
	reason: "reconnect",
	code: "credential-expired"
} }), H = (e, t) => !t.open || $a(t.expiresAt) ? (t.open && (V(e, t, eo), B(e, t, 1e3, "credential-expired")), !0) : !1, to = (e, t) => {
	t.expiryTimer !== null && clearTimeout(t.expiryTimer), t.expiryTimer = null, e.disposed || H(e, t) || t.expiresAt === null || !t.timedExpiry || (t.expiryTimer = setTimeout(() => {
		t.expiryTimer = null, H(e, t) || to(e, t);
	}, Math.min(t.expiresAt - Date.now(), 0x7fffffff)), t.expiryTimer.unref?.());
}, no = (e, t, n) => {
	V(e, t, JSON.stringify({ fin: {
		reason: "protocol-error",
		message: n
	} })), B(e, t, 1008, n);
}, ro = (e, t = 0) => e.conns.size - t + [...e.pendingConns].filter((e) => e.authorizing).length >= e.maxSubscribers, io = (e, t) => e.version >= "2026-11-02" ? t.get(Br) : null, ao = (e, t, n) => n === null ? [] : [...e.conns].filter((e) => e.clientId === t && e.attacher === n), oo = (e) => {
	e.heartbeatTimer !== null || e.heartbeatMs <= 0 || (e.heartbeatTimer = setInterval(() => {
		let t = Date.now();
		for (let n of [...e.conns]) t - n.lastSentAt >= e.heartbeatMs && !H(e, n) && V(e, n, "{}");
	}, e.heartbeatMs), e.heartbeatTimer.unref?.());
}, so = (e, t) => {
	t !== e.heartbeatMs && (e.heartbeatMs = t, e.heartbeatTimer !== null && (clearInterval(e.heartbeatTimer), e.heartbeatTimer = null, oo(e)));
}, co = function* (e) {
	for (let t of e.clients.values()) yield* t.lanes.values();
}, lo = function* (e) {
	yield* co(e);
	for (let t of e.conns) yield* t.lanes.values();
}, uo = (e) => {
	if (e.current?.work?.isIdle === !1) return !1;
	for (let t of lo(e)) if (t.inflight.size > 0) return !1;
	return !0;
}, fo = (e, t) => e.selection.protocols.some((e) => e.name === t), po = (e, t) => ({
	id: e,
	filter: t,
	members: 1,
	engine: Wi(t),
	memo: null,
	pass: null
}), mo = (e, t, n) => {
	if (n === null) return null;
	let r = e.groups.get(t);
	r === void 0 && e.groups.set(t, r = /* @__PURE__ */ new Map());
	let i = r.get(n);
	if (i !== void 0) return i.members += 1, i;
	let a = po(t, n);
	return r.set(n, a), a;
}, ho = (e, t) => {
	if (t === null || --t.members > 0) return;
	let n = e.groups.get(t.id);
	n?.get(t.filter) === t && (n.delete(t.filter), n.size === 0 && e.groups.delete(t.id));
}, go = (e, t, n, r) => {
	let i = e.current?.filter;
	if (i === void 0) return null;
	let a = i(n, r, t.attach);
	if (a !== null && !Mi(a)) throw TypeError("statewire: a filter decider must return a readFilter filter or null");
	return a;
}, _o = (e, t, n) => {
	if (e.memo !== null && e.memo.source === t) return e.memo.encoded;
	let r = P(n ? e.engine.snapshot(t) : Bi(e.filter, t));
	return e.memo = {
		source: t,
		encoded: r
	}, r;
}, vo = (e) => e.op === "remove" ? {
	op: "remove",
	path: e.path
} : {
	op: e.op,
	path: e.path,
	value: e.meta === void 0 ? e.value : sr(structuredClone(e.value), e.meta)
}, yo = (e) => {
	if (e.op === "remove") return e;
	let { value: t, meta: n } = P(e.value);
	return {
		...e,
		value: t,
		...n !== void 0 && { meta: n }
	};
}, bo = (e, t, n) => {
	if (n.length === 0) return [];
	if (t.pass?.flush !== e.flushes) try {
		let r = t.engine.ops(n.map(vo), e.stateHost.snapshot());
		t.pass = {
			flush: e.flushes,
			ops: r.map(yo)
		};
	} catch (n) {
		t.pass = {
			flush: e.flushes,
			error: n
		};
	}
	if ("error" in t.pass) throw t.pass.error;
	return t.pass.ops;
}, xo = JSON.stringify({ fin: {
	reason: "error",
	code: "filter-failed"
} }), So = (e, t, n) => {
	console.error("statewire: read filter failed", n), V(e, t, xo), B(e, t, 1011, "filter-failed");
}, Co = (e, t, n = "reauthorize", r) => {
	let i = r?.retry;
	if (i !== void 0 && (!Number.isSafeInteger(i) || i < 0)) throw Error("statewire: retry must be a nonnegative safe integer");
	t.open && (V(e, t, JSON.stringify({ fin: {
		reason: "reconnect",
		code: n,
		...i !== void 0 && { retry: i }
	} })), B(e, t, 1012, n));
}, wo = JSON.stringify({ fin: {
	reason: "reconnect",
	code: "reauthorize"
} }), To = JSON.stringify({ fin: {
	reason: "unauthorized",
	code: "credential-revoked",
	status: 401
} }), Eo = (e, t) => {
	t.open && (V(e, t, To), B(e, t, 1008, "credential-revoked"));
}, Do = (e) => e.version >= zr, Oo = !1, ko = (e) => {
	Oo || Do(e) || (Oo = !0, console.warn(`statewire: a client attached on Statewire ${e.version}. Versions before ${zr} are deprecated, and hosts stop serving them on 2026-12-28: upgrade the client (TypeScript: statewire 0.30).`));
}, Ao = (e) => Math.max(0, Math.floor(e - Date.now())), jo = (e) => e.expiresAt === null ? null : Ao(e.expiresAt), Mo = (e, t) => ({ fin: {
	reason: e === 403 ? "forbidden" : "unauthorized",
	status: e,
	...t !== void 0 && { code: t }
} }), No = (e) => {
	let t = 0xdeadbeef, n = 0x41c6ce57;
	for (let r = 0; r < e.length; r++) {
		let i = e.charCodeAt(r);
		t = Math.imul(t ^ i, 0x9e3779b1), n = Math.imul(n ^ i, 0x5f356495);
	}
	return t = Math.imul(t ^ t >>> 16, 0x85ebca6b), t ^= Math.imul(n ^ n >>> 13, 0xc2b2ae35), n = Math.imul(n ^ n >>> 16, 0x85ebca6b), n ^= Math.imul(t ^ t >>> 13, 0xc2b2ae35), (4294967296 * (2097151 & n) + (t >>> 0)).toString(36);
}, Po = (e, t) => {
	let n = [...e.clientHeaderNames].map((e) => t.get(e));
	return n.every((e) => e === null) ? null : No(JSON.stringify(n));
}, Fo = (e) => new Headers({
	...e.httpHeaders,
	...e.clientHeaders
}), Io = async (e, t, n, r) => {
	let i = sa(e.clientHeaderNames, n, r), a = Po(e, Fo(i));
	if (a === null || a === t.credentialKey) return null;
	let o;
	try {
		o = await qi(e.authorize, i);
	} catch (e) {
		return e instanceof Response ? Mo(e.status === 403 ? 403 : 401) : (console.error("statewire: credential refresh failed", e), { syn: { expiresIn: jo(t) } });
	}
	return !t.open || $a(t.expiresAt) ? null : t.auth === o.auth ? $a(o.expiresAt) ? Mo(401) : (t.auth = o.auth, t.claims = o.claims, t.expiresAt = o.expiresAt, t.credentialKey = a, t.onCredential?.(o.auth, o.expiresAt, o.claims), to(e, t), { syn: { expiresIn: jo(t) } }) : Mo(403, "identity-mismatch");
}, Lo = (e, t, n) => {
	V(e, t, JSON.stringify({ fin: n.fin })), B(e, t, 1008, n.fin.code ?? n.fin.reason);
}, Ro = (e, t) => {
	let n = /* @__PURE__ */ new Map(), r = e.stateHost.documents(), i = L(e.protocol.name);
	for (let e of t.selection.protocols) if (e.record === "ephemeral") for (let [r, i] of t.documents) i.protocol === e.name && n.set(r, i);
	else for (let [a, o] of r) o.protocol === e.name && a !== i && (o.main || t.included.has(a)) && n.set(a, o);
	return n;
}, zo = (e, t) => {
	let n = Ro(e, t), r = [];
	for (let [i, a] of t.view) n.has(i) || (t.view.delete(i), ho(e, a.group), r.push({
		op: "unmount",
		doc: a.doc
	}));
	for (let [i, a] of n) {
		let n = t.view.get(i);
		if (n !== void 0 && n.value === a.value) continue;
		let o = n?.group ?? null;
		if (n === void 0) {
			let n = go(e, t, a.protocol, a.key);
			o = n === null ? null : t.documents.get(i) === a ? po(i, n) : mo(e, i, n);
		}
		let s;
		try {
			s = o === null ? P(a.value) : _o(o, a.value, !1);
		} catch (t) {
			throw n === void 0 && ho(e, o), t;
		}
		let { value: c, meta: l } = s;
		if (n === void 0) {
			let e = t.nextDoc++;
			t.view.set(i, {
				doc: e,
				value: a.value,
				group: o
			}), r.push({
				op: "mount",
				doc: e,
				protocol: a.protocol,
				...a.key !== null && { key: a.key },
				...a.main && { main: !0 },
				value: c,
				...l !== void 0 && { meta: l }
			});
		} else n.value = a.value, r.push({
			op: "replace",
			doc: n.doc,
			path: [],
			value: c,
			...l !== void 0 && { meta: l }
		});
	}
	return r;
}, Bo = (e) => e.onIncludedChange?.([...e.included].map((e) => JSON.parse(e))), Vo = (e) => new Set(e.map((e) => {
	if (!Array.isArray(e) || e.length !== 2 || typeof e[0] != "string" || !(e[1] === null || Array.isArray(e[1]) && e[1].every((e) => typeof e == "string"))) throw TypeError("statewire: invalid restored include");
	return L(e[0], e[1] ?? void 0);
})), Ho = (e, t) => {
	let n = (e) => {
		let n = t.selection.protocols.find((t) => t.name === e);
		if (n === void 0) throw Error(`statewire: protocol ${e} was not negotiated`);
		return n;
	};
	return {
		get caller() {
			return cs(e, e.clients.get(t.clientId), t);
		},
		context: (e) => (n(e), ri(t.contexts.get(e) ?? {})),
		document: (n, r) => {
			if (r === void 0 && n === e.protocol.name) return e.stateHost.snapshot();
			let i = Ro(e, t);
			if (r !== void 0) return i.get(L(n, r))?.value;
			for (let e of i.values()) if (e.protocol === n && e.main) return e.value;
		},
		mount: (r, i, a, o = a === void 0) => {
			if (n(r).record !== "ephemeral") throw Error(`statewire: protocol ${r} is not ephemeral`);
			let s = P(i);
			if (Ba.encode(JSON.stringify(s)).byteLength > 65536) throw Error("statewire: oversized ephemeral document");
			let c = L(r, a);
			if (o) {
				for (let [e, n] of t.documents) if (n.protocol === r && n.main && e !== c) throw Error(`statewire: ${r} already has a main document`);
			}
			t.documents.set(c, {
				protocol: r,
				key: a === void 0 ? null : [...a],
				main: o,
				value: hr(i)
			}), Xa(e);
		},
		unmount: (n, r) => {
			if (!t.documents.delete(L(n, r))) throw Error("statewire: document is not mounted");
			Xa(e);
		},
		include: (r, i) => {
			if (n(r).record !== void 0) throw Error(`statewire: protocol ${r} is not durable`);
			let a = L(r, i);
			t.included.has(a) || (t.included.add(a), Bo(t), Xa(e));
		},
		exclude: (n, r) => {
			t.included.delete(L(n, r)) && (Bo(t), Xa(e));
		},
		reconnect: (n, r) => Co(e, t, n, r),
		revoke: () => Eo(e, t)
	};
}, Uo = (e, t) => {
	Me(() => {}), e.stateHost?.takeChanged();
	for (let t of lo(e)) for (let n of t.inflight.values()) n.applied && !n.settled && !n.appliedSent && (n.appliedSent = !0, Wo(e, t, n));
	let n = uo(e), r = n !== e.idleWire;
	if (e.pendingOps.length === 0 && e.pendingApplied.size === 0 && e.pendingCmds.size === 0 && !e.viewsDirty && t === void 0 && !r && ![...e.conns].some((e) => e.pendingApplied.length > 0 || e.pendingCmds.length > 0)) return;
	e.idleWire = n, e.viewsDirty = !1, e.flushes += 1, t === void 0 && r && n && e.finOnIdle && (t = { reason: "idle" });
	let i = e.pendingOps, a = e.pendingApplied, o = e.pendingCmds;
	e.pendingOps = [], e.pendingApplied = /* @__PURE__ */ new Map(), e.pendingCmds = /* @__PURE__ */ new Map();
	for (let s of [...e.conns]) {
		if (!s.ready || H(e, s)) continue;
		let c = (e) => (e ?? []).filter((e) => fo(s, e.protocol)), l;
		try {
			l = [...fo(s, e.protocol.name) ? s.mainGroup === null ? i : bo(e, s.mainGroup, i) : [], ...zo(e, s)];
		} catch (t) {
			So(e, s, t);
			continue;
		}
		let u = [
			...c(a.get(s.clientId)),
			...s.pendingApplied.splice(0),
			...c(o.get(s.clientId)),
			...s.pendingCmds.splice(0)
		];
		l.length > 0 ? V(e, s, JSON.stringify({
			ops: l,
			...u.length > 0 && { cmd: u },
			...r && { idle: n }
		})) : u.length > 0 && V(e, s, JSON.stringify({ cmd: u })), r && l.length === 0 && V(e, s, JSON.stringify({ idle: n })), t !== void 0 && (V(e, s, JSON.stringify({ fin: t })), B(e, s));
	}
}, Wo = (e, t, n) => {
	let r = {
		protocol: n.protocol,
		seq: n.seq,
		type: "applied"
	};
	if (t.conn !== null) t.conn.pendingApplied.push(r);
	else {
		let n = e.pendingApplied.get(t.clientId);
		n ? n.push(r) : e.pendingApplied.set(t.clientId, [r]);
	}
	z(e);
}, Go = (e, t, n) => {
	if (t.conn !== null) t.conn.pendingCmds.push(n);
	else {
		let r = e.pendingCmds.get(t.clientId);
		r ? r.push(n) : e.pendingCmds.set(t.clientId, [n]);
	}
	z(e);
}, Ko = (e) => typeof e?.then == "function", qo = (e) => ({
	id: e.id,
	touched: e.touched,
	lanes: Object.fromEntries([...e.lanes.values()].map((e) => [e.protocol, ts(e)])),
	principal: e.principal
}), Jo = (e, t) => {
	if (t.id !== e || !Number.isFinite(t.touched)) throw Error(`statewire: invalid stored client record for ${e}`);
	return {
		id: e,
		touched: t.touched,
		lanes: new Map(Object.entries(t.lanes).map(([t, n]) => {
			if (!Number.isSafeInteger(n) || n < 0) throw Error(`statewire: invalid stored watermark for ${e}`);
			return [t, {
				protocol: t,
				clientId: e,
				conn: null,
				lastSeq: n,
				results: /* @__PURE__ */ new Map(),
				inflight: /* @__PURE__ */ new Map()
			}];
		})),
		principal: typeof t.principal == "string" ? t.principal : void 0,
		stored: !0
	};
}, Yo = (e) => {
	let t = Date.now();
	e.store === null || t - e.prunedAt < Na || (e.prunedAt = t, Promise.resolve().then(() => e.store.prune(t - e.clientIdleMs)).catch((e) => console.error("statewire: pruning client records failed", e)));
}, Xo = (e, t) => {
	if (Ns(e, t), e.store === null || !Oa.test(t) || (e.restored.add(t), setTimeout(() => e.restored.delete(t), 0), e.clients.has(t))) return;
	let n = e.loading.get(t);
	if (n !== void 0) return n;
	Yo(e);
	let r = (n) => {
		n === null || e.clients.has(t) || Date.now() - n.touched > e.clientIdleMs || (e.clients.set(t, Jo(t, n)), e.restored.add(t), setTimeout(() => e.restored.delete(t), 0));
	}, i = e.store.load(t);
	if (!Ko(i)) {
		r(i);
		return;
	}
	let a = i.then(r).finally(() => {
		e.loading.delete(t);
	});
	return e.loading.set(t, a), a;
}, Zo = (e) => {
	let t = e.saves;
	if (e.finished === null) {
		for (; !t.saving && (t.dirty.size > 0 || t.runs.length > 0);) {
			let n = [...t.dirty].flatMap((t) => {
				let n = e.clients.get(t);
				return n === void 0 ? [] : [qo(n)];
			});
			t.dirty.clear();
			let r = () => {
				for (let { id: t } of n) {
					let n = e.clients.get(t);
					n !== void 0 && (n.stored = !0);
				}
			}, i = t.runs.splice(0), a = (e) => {
				console.error("statewire: saving client watermarks failed", e);
				for (let t of i) t.fail(e);
			}, o;
			try {
				o = n.length > 0 ? e.store.save(n) : void 0;
			} catch (e) {
				a(e);
				continue;
			}
			if (Ko(o)) t.saving = o, t.inflight = i, o.then(() => {
				t.saving = null, t.inflight = [], r();
				for (let e of i) e.run();
				Zo(e);
			}, (n) => {
				t.saving = null, t.inflight = [], a(n), Zo(e);
			});
			else {
				r();
				for (let e of i) e.run();
			}
		}
		Yo(e);
	}
}, Qo = (e) => {
	let t = [...e.saves.inflight, ...e.saves.runs];
	e.saves.runs = [], e.saves.dirty.clear();
	let n = e.saves.saving?.catch(() => {}) ?? Promise.resolve();
	if (e.store === null || t.length === 0) return n;
	let r = /* @__PURE__ */ new Map();
	for (let { rec: e, protocol: n, seq: i } of t.flatMap((e) => e.seqs)) {
		let t = r.get(e) ?? /* @__PURE__ */ new Map();
		r.set(e, t), t.set(n, Math.min(t.get(n) ?? i, i));
	}
	let i = [...r].map(([e, t]) => {
		let n = qo(e);
		for (let [e, r] of t) n.lanes[e] = r - 1;
		return n;
	}), a = (e) => console.error("statewire: saving client watermarks failed", e);
	try {
		let t = e.store.save(i);
		return Ko(t) ? (t.catch(a), Promise.all([n, t]).then(() => {})) : n;
	} catch (e) {
		a(e);
		let t = Promise.reject(e);
		return t.catch(() => {}), t;
	}
}, $o = (e, t, n) => {
	e.store === null ? n?.run() : (e.saves.dirty.add(t.id), n !== void 0 && e.saves.runs.push(n), Zo(e));
}, es = (e, t) => {
	let n = Date.now();
	e.results.set(t.seq, {
		ts: n,
		cmd: t
	});
	let r = Math.max(...e.results.keys());
	for (let [t, i] of e.results) t !== r && n - i.ts > 3e4 && e.results.delete(t);
	for (; e.results.size > 256;) e.results.delete(Math.min(...e.results.keys()));
}, ts = (e) => Math.max(e.lastSeq, ...e.inflight.keys()), ns = (e, t, n) => {
	let r = t.selection.protocols.find((e) => e.name === n).record === "ephemeral" ? t.lanes.get(n) : e.clients.get(t.clientId)?.lanes.get(n);
	return r === void 0 ? 0 : ts(r);
}, rs = (e, t, n) => {
	let r = t.selection.protocols.find((e) => e.name === n);
	if (r === void 0) return R("unsupported protocol");
	let i = r.record === "ephemeral", a = i ? t.lanes : e.clients.get(t.clientId).lanes, o = a.get(n);
	return o === void 0 && (o = {
		protocol: n,
		clientId: t.clientId,
		conn: i ? t : null,
		lastSeq: 0,
		results: /* @__PURE__ */ new Map(),
		inflight: /* @__PURE__ */ new Map()
	}, a.set(n, o)), o;
}, is = (e, t, n) => {
	let r = t.results.get(n);
	if (r) {
		if (n === Math.max(...t.results.keys()) || Date.now() - r.ts <= 3e4) {
			Go(e, t, r.cmd);
			return;
		}
		t.results.delete(n);
	}
	let i = t.inflight.get(n);
	i ? i.applied && Wo(e, t, i) : Go(e, t, {
		protocol: t.protocol,
		seq: n,
		type: "expired"
	});
}, as = (e, t, n) => {
	let r = e.clients.get(t.clientId);
	if (r !== void 0) for (let { protocol: e, seq: i } of n) {
		let n = t.selection.protocols.find((t) => t.name === e);
		if (n === void 0 || n.record === "ephemeral") continue;
		let a = r.lanes.get(e);
		if (a === void 0) continue;
		let o = ts(a), s = a.results.size > 0 ? Math.max(...a.results.keys()) : 0, c = /* @__PURE__ */ new Map();
		for (let [e, t] of a.results) e <= i || e > o || (e === s || Date.now() - t.ts <= 3e4) && c.set(e, t.cmd);
		for (let [n, r] of a.inflight) n > i && r.applied && t.pendingApplied.push({
			protocol: e,
			seq: n,
			type: "applied"
		});
		let l = Math.min(o, i + Vn);
		for (let t = i + 1; t <= l; t++) !c.has(t) && !a.inflight.has(t) && c.set(t, {
			protocol: e,
			seq: t,
			type: "expired"
		});
		for (let e of [...c.keys()].sort((e, t) => e - t)) t.pendingCmds.push(c.get(e));
	}
}, os = (e, t, n, r) => {
	n.settled || (n.settled = !0, t.inflight.delete(n.seq), es(t, r), t.lastSeq = Math.max(t.lastSeq, n.seq), n.applied = !0, Go(e, t, r));
}, ss = (e, t, n, r) => os(e, t, n, Ka(n, r)), cs = (e, t, n) => ({
	clientId: t.id,
	auth: n.auth,
	claims: n.claims,
	get isConnected() {
		if (e.clients.get(t.id) !== t) return !1;
		for (let n of e.conns) if (n.clientId === t.id && n.open) return !0;
		return !1;
	}
}), ls = (e, t, n, r) => os(e, t, n, {
	protocol: n.protocol,
	seq: n.seq,
	type: "rejected",
	code: "invalid-params",
	message: r
}), us = (e, t, n, r) => {
	let i = e.clients.get(n.clientId), a = {
		protocol: r.protocol,
		seq: r.seq,
		method: r.method,
		applied: !1,
		appliedSent: !1,
		settled: !1
	};
	t.inflight.set(r.seq, a);
	let o = ri(n.contexts.get(r.protocol) ?? {});
	return {
		seqs: t.conn === null ? [{
			rec: i,
			protocol: r.protocol,
			seq: r.seq
		}] : [],
		run: () => ds(e, t, n, i, a, r, o),
		fail: () => os(e, t, a, {
			protocol: a.protocol,
			seq: a.seq,
			type: "rejected",
			code: "unavailable",
			message: "the host could not record the command"
		})
	};
}, ds = (e, t, n, r, i, a, o) => {
	if (i.settled || e.finished !== null) return;
	if (!Array.isArray(a.params)) {
		ls(e, t, i, "params must be an array");
		return;
	}
	let s = a.params;
	if (a.meta !== void 0) try {
		s = sr(s, a.meta, { rejectUnknown: !0 });
	} catch (n) {
		ls(e, t, i, `invalid params: ${n.message}`);
		return;
	}
	try {
		rr(s);
	} catch (n) {
		ls(e, t, i, `invalid params: ${n.message}`);
		return;
	}
	if (a.method === "statewire/commands") {
		if (s.length > 0) {
			ls(e, t, i, "statewire/commands takes no params");
			return;
		}
		let n = [...e.commandsHost?.methods?.() ?? [], "statewire/commands"].sort();
		os(e, t, i, {
			protocol: i.protocol,
			seq: i.seq,
			type: "result",
			payload: n
		});
		return;
	}
	let c = n.selection.protocols.find((e) => e.name === a.protocol).version, l = {
		method: a.method,
		params: s
	};
	if (a.protocol === e.protocol.name) try {
		l = Xr(e.adapters, c, l);
	} catch (n) {
		ls(e, t, i, n.message);
		return;
	}
	let u = a.protocol === e.protocol.name ? l.method : `${a.protocol}/${l.method}`;
	e.commandsHost.submit({
		method: u,
		params: l.params,
		clientId: r.id,
		caller: cs(e, r, n),
		attach: n.attach,
		context: o,
		version: c,
		onApplied: () => {
			i.settled || i.applied || (i.applied = !0, t.lastSeq = Math.max(t.lastSeq, i.seq), z(e));
		},
		onSettle: (n) => ss(e, t, i, n)
	}).catch((n) => {
		i.settled || ss(e, t, i, {
			type: "rejected",
			error: n
		});
	});
}, fs = (e, t, n) => ({
	type: "refused",
	syn: { syn: {
		protocols: t.selection.protocols.map((n) => ({
			name: n.name,
			seq: ns(e, t, n.name)
		})),
		...n !== void 0 && { retry: n }
	} }
}), ps = (e) => e instanceof TypeError || e instanceof RangeError || e instanceof A, ms = (e, t, n) => {
	for (let e of n.cmd) if (!fo(t, e.protocol)) return R("unsupported protocol");
	for (let r of n.ctx ?? []) {
		if (!fo(t, r.protocol)) return R("unsupported context protocol");
		try {
			e.current?.validateContext?.(r.protocol, ri(r.value), t.attach);
		} catch (e) {
			if (!ps(e)) throw e;
			return R(e.message);
		}
	}
}, hs = (e, t, n) => {
	for (let e of n.ctx ?? []) t.contexts.set(e.protocol, ri(e.value));
	for (let r of n.ctx ?? []) e.current?.contextChanged?.(r.protocol, ri(r.value), t.attach);
}, gs = (e, t, n) => {
	if (H(e, t)) return { type: "expired" };
	ms(e, t, n), hs(e, t, n);
	let r = e.clients.get(t.clientId);
	r.touched = Date.now();
	let i = new Map(n.cmd.map((n) => [n.protocol, rs(e, t, n.protocol)])), a = new Map([...i].map(([e, t]) => [e, ts(t)])), o = n.cmd.filter((e) => e.seq > a.get(e.protocol));
	for (let t of n.cmd) t.seq <= a.get(t.protocol) && is(e, i.get(t.protocol), t.seq);
	let s = 0;
	for (let [n, r] of i) {
		let i = o.find((e) => e.protocol === n);
		if (i !== void 0) {
			if (i.seq !== a.get(n) + 1) return fs(e, t);
			r.conn === null && (s += o.filter((e) => e.protocol === n).length);
		}
	}
	if (s > 0) {
		let n = 0;
		for (let e of r.lanes.values()) n += e.inflight.size;
		let i = 0;
		for (let t of co(e)) i += t.inflight.size;
		if (n + s > 256 || i + s > e.maxInflightCommands) return fs(e, t, Bn);
	}
	if (o.length > 0 && e.pushback) {
		let n = e.pushback();
		if (n !== null) {
			if (!Number.isSafeInteger(n) || n < 0) throw TypeError("pushback must return a nonnegative safe integer or null");
			return fs(e, t, n);
		}
	}
	if (H(e, t)) return { type: "expired" };
	let c = o.map((n) => us(e, i.get(n.protocol), t, n)), l = () => {
		for (let e of c) e.run();
		for (let [t, n] of i) {
			let r = o.findLast((e) => e.protocol === t);
			r !== void 0 && n.conn === null && Go(e, n, {
				protocol: t,
				seq: r.seq,
				dur: !0
			});
		}
		z(e);
	}, u = (t) => {
		for (let e of c) e.fail(t);
		z(e);
	}, d = c.flatMap((e) => e.seqs);
	return s > 0 ? $o(e, r, {
		run: l,
		fail: u,
		seqs: d
	}) : l(), { type: "ok" };
}, _s = (e, t, n) => {
	if (!t.open || e.disposed || e.finished !== null || H(e, t)) return;
	if (Wa(n)) {
		V(e, t, JSON.stringify({ fin: {
			reason: "protocol-error",
			message: "frame too large"
		} })), B(e, t, 1009, "frame too large");
		return;
	}
	if (n === "{}") {
		t.sawFrame && V(e, t, "{}");
		return;
	}
	if (t.refreshQueue !== null) {
		if (t.refreshQueueBytes += Ba.encode(n).byteLength, t.refreshQueue.length >= 256 || t.refreshQueueBytes > 8388608) return no(e, t, "too many frames during a credential refresh");
		t.refreshQueue.push(n);
		return;
	}
	let r = !t.sawFrame;
	t.sawFrame = !0;
	let i, a;
	try {
		if (r) i = Ja(n).frame;
		else {
			let r = Ya(n, Do(t.selection));
			if (i = r.frame, r.headers !== void 0) try {
				a = Cs(r.headers);
			} catch {
				return no(e, t, "malformed headers");
			}
		}
	} catch (n) {
		no(e, t, La(n) ?? "malformed frame");
		return;
	}
	if (a === void 0) {
		vs(e, t, i);
		return;
	}
	let o = Po(e, Fo(sa(e.clientHeaderNames, t.upgradeHeaders, a)));
	if (o === null || o === t.credentialKey) {
		vs(e, t, i);
		return;
	}
	let s = [];
	t.refreshQueue = s, t.refreshQueueBytes = 0, Io(e, t, t.upgradeHeaders, a).then((n) => {
		if (t.refreshQueue = null, t.open && !H(e, t)) {
			if (n !== null && "fin" in n) return Lo(e, t, n);
			n !== null && V(e, t, JSON.stringify(n)), vs(e, t, i);
			for (let n of s) _s(e, t, n);
		}
	}).catch((n) => {
		t.refreshQueue = null, console.error("statewire: credential refresh failed", n), B(e, t, 1011, "credential refresh failed");
	});
}, vs = (e, t, n) => {
	if (!t.open || e.disposed || e.finished !== null) return;
	let r;
	try {
		if (n.res !== void 0) {
			if (!za(t.selection)) return no(e, t, "unknown frame key: 'res'");
			as(e, t, n.res), z(e);
		}
		if (n.cmd.length === 0 && !n.ctx?.length) return;
		r = gs(e, t, n);
	} catch (n) {
		let r = La(n);
		if (r === null) throw n;
		no(e, t, r);
		return;
	}
	r.type === "refused" && V(e, t, JSON.stringify(r.syn));
}, ys = (e, t) => (n) => {
	try {
		e(n);
	} catch (e) {
		console.error("statewire: handling a frame failed", e);
		try {
			t();
		} catch {}
	}
}, U = (e, t, n, r) => {
	if (t.open) {
		t.open = !1, e.pendingConns.delete(t), t.timer !== null && clearTimeout(t.timer);
		try {
			t.socket.close(n, Ia(r));
		} catch {}
	}
}, bs = (e, t) => {
	if (!e.open) return !1;
	try {
		return e.socket.send(t), !0;
	} catch {
		return !1;
	}
}, xs = (e) => {
	try {
		e.send(JSON.stringify({ fin: {
			reason: "reconnect",
			code: "overloaded",
			message: Pa
		} }));
	} catch {}
	try {
		e.close(1013, Pa);
	} catch {}
	return null;
}, Ss = (e, t, n, r) => {
	let i = n instanceof Response ? n : null;
	i === null && console.error("statewire: authorize failed", n);
	let a = i?.status === 401 || i?.status === 403, o = i?.status, s = a ? r ?? "unauthorized" : i?.statusText || (o === void 0 ? "authorization failed" : `HTTP ${o}`);
	bs(t, JSON.stringify({ fin: {
		reason: o === 403 ? "forbidden" : a ? "unauthorized" : "error",
		message: s,
		...o !== void 0 && { status: o }
	} })), U(e, t, a ? 1008 : 1011, s);
}, Cs = (e) => {
	let t = /* @__PURE__ */ new Set();
	for (let n of Object.keys(e)) {
		let e = n.toLowerCase();
		if (t.has(e)) throw TypeError("duplicate header name");
		t.add(e);
	}
	return Object.fromEntries(new Headers(e));
}, ws = (e, t, n, r, i) => {
	let a = null, o = !1, s = [], c = 0;
	return r.then(() => {
		if (!(o || e.disposed)) {
			a = i();
			for (let e of s.splice(0)) a?.message(e);
		}
	}, (e) => {
		if (console.error("statewire: loading a client record failed", e), !o) try {
			n.close(1011, "client record unavailable");
		} catch {}
	}), {
		clientId: t,
		message: (e) => {
			if (a !== null) a.message(e);
			else if (!o) {
				if (Wa(e)) {
					o = !0;
					try {
						n.send(JSON.stringify({ fin: {
							reason: "protocol-error",
							message: "frame too large"
						} })), n.close(1009, "frame too large");
					} catch {}
					return;
				}
				if (c += Ba.encode(e).byteLength, s.length >= 256 || c > 8388608) {
					o = !0;
					let e = "too many frames while loading client state";
					try {
						n.send(JSON.stringify({ fin: {
							reason: "protocol-error",
							message: e
						} })), n.close(1008, Ia(e));
					} catch {}
					return;
				}
				s.push(e);
			}
		},
		close: () => {
			o = !0, a?.close();
		}
	};
}, Ts = (e, t, n, r) => {
	let i = e.authorize;
	if (r.authorized === !0) {
		if ($a(r.expiresAt)) {
			try {
				n.send(eo);
			} catch {}
			try {
				n.close(1e3, "credential-expired");
			} catch {}
			return null;
		}
		let a = typeof r.auth == "string" ? r.auth : void 0;
		if (i !== void 0 && a === void 0) {
			try {
				n.send(wo), n.close(1012, "reauthorize");
			} catch {}
			return null;
		}
		let o = () => Rs(e, t, n, !0, a, r.selection, void 0, r.expiresAt, {
			...r,
			timedExpiry: e.expiryTimers,
			upgradeHeaders: Cs(r.headers ?? {})
		})?.connection ?? null, s = Xo(e, t);
		return s === void 0 ? o() : ws(e, t, n, s, o);
	}
	let a = (e, t) => {
		try {
			n.close(e, Ia(t));
		} catch {}
		return null;
	};
	if (e.disposed) return a(1001, "disposed");
	if (!Oa.test(t)) return a(1008, "invalid client id");
	if (Uo(e), e.finished !== null) {
		try {
			n.send(JSON.stringify({ fin: e.finished }));
		} catch {}
		return a(1e3, "finished");
	}
	let o = {
		socket: n,
		open: !0,
		authorizing: !1,
		queued: [],
		queuedBytes: 0,
		timer: null,
		connection: null
	};
	return e.pendingConns.add(o), o.timer = setTimeout(() => Ss(e, o, new Response(null, { status: 401 })), e.wsInitTimeoutMs), o.timer.unref?.(), {
		clientId: t,
		message: ys((a) => {
			if (o.connection !== null) {
				o.connection.message(a);
				return;
			}
			if (!o.open || e.disposed || e.finished !== null) return;
			if (Wa(a)) {
				bs(o, JSON.stringify({ fin: {
					reason: "protocol-error",
					message: "frame too large"
				} })), U(e, o, 1009, "frame too large");
				return;
			}
			if (o.authorizing) {
				if (o.queuedBytes += Ba.encode(a).byteLength, o.queued.length >= 256 || o.queuedBytes > 8388608) {
					let t = "too many frames during authorization";
					bs(o, JSON.stringify({ fin: {
						reason: "protocol-error",
						message: t
					} })), U(e, o, 1008, t);
					return;
				}
				o.queued.push(a);
				return;
			}
			let s;
			try {
				s = Ja(a);
			} catch (t) {
				if (t instanceof Response) {
					Ss(e, o, t);
					return;
				}
				let n = La(t) ?? "malformed frame";
				bs(o, JSON.stringify({ fin: {
					reason: "protocol-error",
					message: n
				} })), U(e, o, 1008, n);
				return;
			}
			let c = s.frame, l, u;
			try {
				l = Cs(r.headers ?? {}), u = Cs(s.headers);
			} catch {
				bs(o, JSON.stringify({ fin: {
					reason: "protocol-error",
					message: "malformed headers"
				} })), U(e, o, 1008, "malformed headers");
				return;
			}
			let d = r.headers === void 0 && e.allowedOrigins !== "*" ? $i : na(e.allowedOrigins, l);
			if (d !== null) {
				d === "origin can't be checked: the adapter passed no upgrade headers" && !e.warnedHeaderless && (e.warnedHeaderless = !0, console.error(`statewire: ${$i}; refusing the attach (pass the upgrade request's headers, or set allowedOrigins: "*")`)), Ss(e, o, new Response(null, { status: 403 }), d);
				return;
			}
			let f = {
				...u,
				...l
			};
			ro(e, ao(e, t, f["statewire-attacher"] ?? null).length) ? (bs(o, JSON.stringify({ fin: {
				reason: "reconnect",
				code: "overloaded",
				message: Pa
			} })), U(e, o, 1013, Pa)) : (o.authorizing = !0, Promise.resolve().then(async () => {
				let n = sa(e.clientHeaderNames, l, u), r = await qi(i, n);
				return await Xo(e, t), {
					...r,
					key: Po(e, Fo(n))
				};
			}).then(({ auth: i, expiresAt: a, claims: s, key: l }) => {
				if (!o.open || e.disposed || e.finished !== null) return;
				let u = ei(new Headers(f), e.wireVersion, [e.protocol]);
				if ("fin" in u) {
					bs(o, JSON.stringify(u)), U(e, o, 1008, u.fin.message);
					return;
				}
				let d = io(u, new Headers(f));
				r.onAuthorized?.(i, u, a, d, s), o.open = !1, e.pendingConns.delete(o), o.timer !== null && clearTimeout(o.timer);
				let p;
				try {
					p = Rs(e, t, n, !0, i, u, c, a, {
						timedExpiry: e.expiryTimers,
						attacher: d,
						retire: !0,
						claims: s,
						upgradeHeaders: Cs(r.headers ?? {}),
						...r.onCredential !== void 0 && { onCredential: r.onCredential },
						...r.onIncludedChange !== void 0 && { onIncludedChange: r.onIncludedChange }
					});
				} catch (e) {
					if (La(e) === null) throw e;
					return;
				}
				if (p !== null) {
					p.conn.credentialKey = l, o.connection = p.connection;
					for (let e of o.queued.splice(0)) p.connection.message(e);
				}
			}).catch((t) => {
				o.open && Ss(e, o, t);
			}));
		}, () => U(e, o, 1011, "internal error")),
		close: () => {
			o.connection === null ? U(e, o) : o.connection.close();
		}
	};
}, Es = (e, t, n) => t.has(n.id) || e.restored.has(n.id) || e.saves.dirty.has(n.id) || [...n.lanes.values()].some((e) => e.inflight.size > 0), Ds = (e) => new Set([...e.conns].map((e) => e.clientId)), Os = (e, t) => e.touched - t.touched, ks = (e, t) => {
	let n = Date.now() - e.clientIdleMs;
	for (let r of [...e.clients.values()]) r.touched < n && !Es(e, t, r) && e.clients.delete(r.id);
	for (let t of [...e.dropped.values()]) t.touched < n && e.dropped.delete(t.id);
}, As = (e) => {
	let t = /* @__PURE__ */ new Map();
	for (let n of [...e].sort(Os)) {
		let e = t.get(n.principal);
		e === void 0 ? t.set(n.principal, [n]) : e.push(n);
	}
	return [...t.values()];
}, js = (e, t) => {
	let n = As([...e.dropped.values(), ...e.clients.values()]).map((t) => ({
		held: t.length,
		kept: t.filter((t) => e.dropped.get(t.id) === t)
	})).filter((e) => e.kept.length > 0), r = n.find((e) => e.kept[0].principal === t);
	if (r === void 0) for (let t of n) t.held > e.clientRecordsPerPrincipal && (r === void 0 || t.held > r.held) && (r = t);
	return r !== void 0 && (e.dropped.delete(r.kept[0].id), !0);
}, Ms = (e, t, n) => {
	if (t.stored !== !0) {
		if (e.dropped.size >= e.clientWatermarkLimit && !js(e, n)) return !1;
		e.dropped.set(t.id, qo(t));
	}
	return e.clients.delete(t.id), !0;
}, Ns = (e, t) => {
	let n = e.dropped.get(t);
	n === void 0 || e.clients.has(t) || (e.dropped.delete(t), Date.now() - n.touched > e.clientIdleMs || (e.clients.set(t, {
		...Jo(t, n),
		stored: !1
	}), e.restored.add(t), setTimeout(() => e.restored.delete(t), 0)));
}, Ps = (e, t) => As(e.clients.values()).map((n) => ({
	principal: n[0].principal,
	held: n.length,
	evictable: n.filter((n) => !Es(e, t, n))
})), Fs = (e, t, n) => {
	for (;;) {
		let r;
		for (let t of e) t.evictable.length > 0 && (r === void 0 || t.held > r.held) && (r = t);
		if (r === void 0) return !1;
		if (Ms(t, r.evictable[0], n)) return r.evictable.shift(), --r.held, !0;
		for (let t of e) t.evictable = t.evictable.filter((e) => e.stored === !0);
	}
}, Is = (e, t, n) => {
	if (e.clients.has(t)) return !0;
	let r = Ds(e);
	ks(e, r);
	let i = [...e.clients.values()].filter((e) => e.principal === n).sort(Os), a = i.length, o = i.filter((t) => !Es(e, r, t)), s = () => {
		let t = o[0];
		return t === void 0 || !Ms(e, t, n) ? !1 : (o.shift(), --a, !0);
	};
	for (; a >= e.clientRecordsPerPrincipal && s(););
	if (a >= e.clientRecordsPerPrincipal && o.length > 0) return !1;
	for (; e.clients.size >= e.clientRecordLimit && s(););
	if (e.clients.size < e.clientRecordLimit) return !0;
	let c = Ps(e, r);
	for (; e.clients.size >= e.clientRecordLimit && Fs(c, e, n););
	return e.clients.size < e.clientRecordLimit || [...e.clients.values()].every((t) => Es(e, r, t));
}, Ls = (e, t) => {
	let n = Ds(e);
	if (ks(e, n), e.clients.size <= e.clientRecordLimit) return;
	let r = Ps(e, n);
	for (; e.clients.size > e.clientRecordLimit;) if (!Fs(r, e, t)) return;
}, Rs = (e, t, n, r = !1, i = void 0, a = {
	version: e.wireVersion.version,
	protocols: [{
		name: e.protocol.name,
		version: e.protocol.version
	}]
}, o = { cmd: [] }, s = null, c = {}) => {
	let l = Vo(c.included ?? []), u = c.attacher ?? null, d = c.retire === !0 ? ao(e, t, u) : [], f = (e, t) => {
		try {
			n.close(e, Ia(t));
		} catch {}
		return null;
	};
	if (e.disposed) return f(1001, "disposed");
	if (!Oa.test(t)) return f(1008, "invalid client id");
	if (Uo(e), e.finished !== null) {
		try {
			n.send(JSON.stringify({ fin: e.finished }));
		} catch {}
		return f(1e3, "finished"), null;
	}
	if (ro(e, d.length)) return xs(n);
	if ($a(s)) {
		try {
			n.send(eo);
		} catch {}
		return f(1e3, "credential-expired");
	}
	let p = e.clients.get(t);
	if (Aa(p, i)) {
		try {
			n.send(JSON.stringify({ fin: {
				reason: "forbidden",
				message: ka,
				status: 403
			} }));
		} catch {}
		return f(1008, ka);
	}
	if (p === void 0 && !Is(e, t, i)) {
		try {
			n.send(Ma);
		} catch {}
		return f(1013, ja);
	}
	for (let t of d) Co(e, t, "replaced");
	let m = p ?? (() => {
		let n = {
			id: t,
			touched: Date.now(),
			lanes: /* @__PURE__ */ new Map(),
			principal: i
		};
		return e.clients.set(t, n), n;
	})();
	m.principal ??= i, m.touched = Date.now();
	let h = {
		selection: a,
		clientId: t,
		socket: n,
		open: !0,
		ready: !1,
		sawFrame: r,
		lastSentAt: 0,
		lease: null,
		attacher: u,
		auth: i,
		claims: c.claims,
		upgradeHeaders: c.upgradeHeaders ?? {},
		refreshQueue: null,
		refreshQueueBytes: 0,
		credentialKey: null,
		onCredential: c.onCredential,
		expiresAt: s,
		expiryTimer: null,
		timedExpiry: c.timedExpiry ?? !0,
		lanes: /* @__PURE__ */ new Map(),
		contexts: /* @__PURE__ */ new Map(),
		documents: /* @__PURE__ */ new Map(),
		included: l,
		onIncludedChange: c.onIncludedChange,
		view: /* @__PURE__ */ new Map(),
		mainGroup: null,
		nextDoc: 1,
		pendingApplied: [],
		pendingCmds: [],
		attach: void 0
	};
	if (h.attach = Ho(e, h), e.conns.add(h), o.res !== void 0 && !za(a)) return no(e, h, "unknown frame key: 'res'"), R("unknown frame key: 'res'");
	try {
		for (let e of a.protocols) {
			let t = o.cmd.find((t) => t.protocol === e.name);
			e.record === "ephemeral" && t && t.seq !== 1 && R("ephemeral lane gap");
		}
		ms(e, h, o), hs(e, h, o), e.current?.attaching?.(h.attach);
	} catch (t) {
		let n = La(t);
		throw n === null ? B(e, h, 1011, "attach failed") : no(e, h, n), t;
	}
	if (Ls(e, i), oo(e), to(e, h), !h.open) return null;
	let g = (e) => a.protocols.find((t) => t.name === e.protocol)?.record === "ephemeral", _ = o.cmd.filter(g), v = o.cmd.filter((e) => !g(e)), y = (t) => {
		if (t.length === 0) return null;
		try {
			return gs(e, h, { cmd: t });
		} catch (t) {
			let n = La(t);
			throw n === null || no(e, h, n), t;
		}
	}, b = y(_);
	if (_.length > 0 && Uo(e), m.lanes.size > 0 && $o(e, m), H(e, h)) return null;
	let x = [];
	try {
		if (fo(h, e.protocol.name)) {
			e.pendingOps.length > 0 && Uo(e), h.mainGroup = mo(e, L(e.protocol.name, e.key), go(e, h, e.protocol.name, e.key ?? null));
			let t = e.stateHost.snapshot(), { value: n, meta: r } = h.mainGroup === null ? P(t) : _o(h.mainGroup, t, !0);
			x.push({
				op: "mount",
				protocol: e.protocol.name,
				...e.key !== void 0 && { key: e.key },
				main: !0,
				value: n,
				...r !== void 0 && { meta: r }
			});
		}
		x.push(...zo(e, h));
	} catch (t) {
		return So(e, h, t), null;
	}
	o.res !== void 0 && as(e, h, o.res);
	let S = [...h.pendingApplied.splice(0), ...h.pendingCmds.splice(0)], ee = {
		ops: x,
		syn: {
			version: a.version,
			protocols: a.protocols.map((t) => ({
				...t,
				seq: t.record === "ephemeral" ? 0 : ns(e, h, t.name)
			})),
			...e.idleWire && { idle: !0 },
			...h.expiresAt !== null && Do(a) && { expiresIn: Ao(h.expiresAt) }
		},
		...S.length > 0 && { cmd: S }
	};
	h.ready = !0, ko(a), V(e, h, JSON.stringify(ee)), b?.type === "refused" && V(e, h, JSON.stringify(b.syn));
	let te = y(v);
	return te?.type === "refused" && V(e, h, JSON.stringify(te.syn)), {
		conn: h,
		connection: {
			clientId: t,
			message: ys((t) => _s(e, h, t), () => B(e, h, 1011, "internal error")),
			close: () => B(e, h)
		}
	};
}, zs = (e, t, n, r = {}) => Ts(e, t, n, r), Bs = (e, t) => {
	if (t.retry !== void 0 && (!Number.isSafeInteger(t.retry) || t.retry < 0)) throw Error("statewire: retry must be a nonnegative safe integer");
	if (!(e.finished !== null || e.disposed)) {
		e.commandsHost?.abort?.(), e.finished = t, e.abandoned = Qo(e);
		for (let n of [...e.pendingConns]) bs(n, JSON.stringify({ fin: t })), U(e, n, 1e3, t.reason);
		Uo(e, t);
	}
}, Vs = (e, t, n, r) => {
	for (let i of [...e.conns]) (t === void 0 || t(i.attach)) && Co(e, i, n, r);
}, Hs = (e) => {
	e.disposed = !1, e.stateHost?.setOnOp((t) => Za(e, t)), e.stateHost?.setOnDocuments(() => Xa(e));
	for (let t of e.conns) to(e, t);
}, Us = (e) => {
	e.disposed = !0;
	for (let t of e.conns) t.expiryTimer !== null && clearTimeout(t.expiryTimer), t.expiryTimer = null;
	e.heartbeatTimer !== null && (clearInterval(e.heartbeatTimer), e.heartbeatTimer = null), e.stateHost?.setOnOp(null), e.stateHost?.setOnDocuments(null);
}, Ws = (e, t, n) => {
	let [r] = gt(() => {
		let e = {
			protocol: {
				name: Ur,
				version: Hr
			},
			adapters: [],
			key: void 0,
			wireVersion: Ra,
			heartbeatMs: Hn,
			expiryTimers: n?.hibernatable !== !0,
			wsInitTimeoutMs: Un,
			maxSubscribers: Wn,
			maxInflightCommands: zn,
			streamQueueSize: 256,
			clientRecordLimit: Gn,
			clientRecordsPerPrincipal: 64,
			clientWatermarkLimit: Kn,
			finOnIdle: !1,
			pushback: void 0,
			authorize: void 0,
			allowedOrigins: [],
			clientHeaderNames: aa(void 0),
			warnedHeaderless: !1,
			clientIdleMs: qn,
			clients: /* @__PURE__ */ new Map(),
			dropped: /* @__PURE__ */ new Map(),
			conns: /* @__PURE__ */ new Set(),
			pendingConns: /* @__PURE__ */ new Set(),
			pendingOps: [],
			groups: /* @__PURE__ */ new Map(),
			flushes: 0,
			pendingApplied: /* @__PURE__ */ new Map(),
			pendingCmds: /* @__PURE__ */ new Map(),
			viewsDirty: !1,
			idleWire: !0,
			finished: null,
			disposed: !1,
			flushScheduled: !1,
			heartbeatTimer: null,
			stateHost: null,
			commandsHost: null,
			current: null,
			store: n?.clients ?? null,
			loading: /* @__PURE__ */ new Map(),
			restored: /* @__PURE__ */ new Set(),
			saves: {
				dirty: /* @__PURE__ */ new Set(),
				runs: [],
				inflight: [],
				saving: null
			},
			prunedAt: 0,
			abandoned: Promise.resolve(),
			released: [],
			post: ra(() => {
				e.flushScheduled = !1, Uo(e);
				for (let t of e.released.splice(0)) try {
					t();
				} catch (e) {
					console.error("statewire: afterBroadcast callback failed", e);
				}
			}),
			connect: (t, n, r) => zs(e, t, n, r),
			finish: (t) => Bs(e, t),
			reconnect: (t, n, r) => Vs(e, t, n, r),
			stream: (t) => wa(e, t),
			frames: (t) => Da(e, t),
			idle: () => e.conns.size === 0 && e.pendingConns.size === 0 && e.commandsHost?.idle?.() !== !1 && uo(e)
		};
		return e;
	});
	r.protocol = t?.protocol ?? {
		name: "default",
		version: "2026-09-30"
	}, r.adapters = Yr(r.protocol), r.key = t?.key, r.wireVersion = t?.wireVersion ?? Ra, so(r, t?.heartbeatIntervalMs ?? 15e3), r.pushback = t?.pushback, r.wsInitTimeoutMs = t?.wsInitTimeoutMs ?? 5e3;
	let i = t?.maxSubscribers === void 0 ? Wn : t.maxSubscribers;
	if (!Number.isInteger(i) || i < 1) throw TypeError("maxSubscribers must be a positive integer");
	r.maxSubscribers = i;
	let a = t?.maxInflightCommands === void 0 ? zn : t.maxInflightCommands;
	if (!Number.isInteger(a) || a < 1) throw TypeError("maxInflightCommands must be a positive integer");
	r.maxInflightCommands = a;
	let o = t?.streamQueueSize === void 0 ? 256 : t.streamQueueSize;
	if (!Number.isInteger(o) || o < 1) throw TypeError("streamQueueSize must be a positive integer");
	r.streamQueueSize = o, r.clientRecordLimit = t?.clientRecordLimit ?? 1024;
	let s = t?.clientRecordsPerPrincipal ?? 64;
	if (!Number.isInteger(s) || s < 1) throw TypeError("clientRecordsPerPrincipal must be a positive integer");
	r.clientRecordsPerPrincipal = s;
	let c = t?.clientWatermarkLimit ?? 16384;
	if (!Number.isInteger(c) || c < 0) throw TypeError("clientWatermarkLimit must be a nonnegative integer");
	r.clientWatermarkLimit = c;
	let l = t?.clientIdleMs ?? 2592e6;
	if (!Number.isFinite(l) || l <= 0) throw TypeError("clientIdleMs must be finite and positive");
	r.clientIdleMs = l, r.finOnIdle = t?.finOnIdle ?? !1, r.authorize = t?.authorize, r.allowedOrigins = ea(t?.allowedOrigins), r.clientHeaderNames = aa(t?.clientHeaderNames);
	let u = wn(e);
	return Qa(r, u), k(() => {
		Qa(r, u), z(r);
	}), k(() => (Hs(r), () => Us(r)), [r]), r;
}, Gs = (e, t, n) => {
	let r = xn(() => Ws(e, t, n)), i = !1, a = {
		connect: (e, t, n) => Me(() => r.getValue().connect(e, t, n)),
		stream: (e) => Me(() => r.getValue().stream(e)),
		frames: (e) => Me(() => r.getValue().frames(e)),
		finish: (e) => Me(() => r.getValue().finish(e)),
		reconnect: (e, t, n) => Me(() => r.getValue().reconnect(e, t, n)),
		dispose: () => {
			let e = r.getValue();
			return i || (i = !0, Me(() => e.finish({
				reason: "reconnect",
				code: "evicted"
			})), r.unmount()), e.abandoned;
		}
	};
	return Ks.set(a, () => !i && r.getValue().idle()), a;
}, Ks = /* @__PURE__ */ new WeakMap(), qs = (e) => Ks.get(e)?.() ?? !1, Js = "client", Ys = (e) => {
	if (!e) throw Error("statewire: cannot resolve client id: missing url");
	let t;
	try {
		t = new URL(e, "http://statewire");
	} catch {
		throw Error(`statewire: cannot resolve client id: unparseable url "${e}"`);
	}
	let n = t.searchParams.get(Js);
	if (!n) throw Error(`statewire: url is missing the "${Js}" query parameter`);
	if (!Oa.test(n)) throw Error("statewire: invalid client id");
	return n;
}, Xs = (e, t) => typeof t == "string" ? t : (e.send(JSON.stringify({ fin: {
	reason: "protocol-error",
	message: "malformed frame"
} })), e.close(1008, "malformed frame"), null), Zs = "statewire.v1", Qs = (e) => {
	if (e.headers.get("Upgrade")?.toLowerCase() === "websocket") return "ws";
	let { pathname: t } = new URL(e.url);
	return t.endsWith("/stream") ? "stream" : t.endsWith("/frames") ? "frames" : null;
}, $s = (e, t) => Response.json({ detail: t }, { status: e }), ec = (e) => ({
	protocol: Zs,
	attach: (t) => {
		try {
			t.send(JSON.stringify({ fin: {
				reason: "forbidden",
				message: e,
				status: 403
			} }));
		} catch {}
		try {
			t.close(1008, Ia(e));
		} catch {}
	}
}), tc = (e) => {
	if (!(e.headers.get("Sec-WebSocket-Protocol") ?? "").split(",").some((e) => e.trim() === "statewire.v1")) return $s(400, `${Zs} is required`);
	try {
		return Ys(e.url);
	} catch (e) {
		return $s(400, e.message);
	}
}, nc = (e, t) => {
	let n = tc(e);
	return n instanceof Response ? n : ec(t);
}, rc = (e) => {
	let { transport: t, clients: n, ...r } = e, i = !1, a = null, o = Gs(t, r, n === void 0 ? void 0 : { clients: n }), s = ea(r.allowedOrigins), c = {
		fetch: async (e) => {
			if (i) return new Response("disposed", { status: 410 });
			let t = Qs(e);
			return t === null ? new Response(null, { status: 404 }) : t === "ws" ? new Response("websocket upgrades are not served here", { status: 426 }) : t === "frames" ? e.method === "POST" ? o.frames(e) : new Response(null, {
				status: 405,
				headers: { Allow: "POST" }
			}) : o.stream(e);
		},
		upgrade: async (e) => {
			if (Qs(e) !== "ws") throw Error("statewire: upgrade requires a WebSocket upgrade");
			if (i) return new Response("disposed", { status: 410 });
			let t = Object.fromEntries(e.headers), n = na(s, t);
			if (n !== null) return nc(e, n);
			let r = tc(e);
			return r instanceof Response ? r : {
				protocol: Zs,
				attach: (e) => {
					let n = o.connect(r, e, { headers: t });
					n !== null && (e.onmessage = ({ data: t }) => {
						let r = Xs(e, t);
						r !== null && n.message(r);
					}, e.onclose = () => n.close());
				}
			};
		},
		finish: (e) => {
			i || o.finish(e);
		},
		reconnect: (e, t, n) => {
			i || o.reconnect(e, t, n);
		},
		close: () => (i = !0, a ??= o.dispose())
	};
	return ic.set(c, () => !i && qs(o)), c;
}, ic = /* @__PURE__ */ new WeakMap(), ac = (e) => ic.get(e)?.() ?? !1, oc = (e, t) => {
	let n = fi(e);
	if (n?.submit === void 0) throw TypeError("statewire: commandsAs takes the commands useStatewireCommands returns");
	let r = Object.freeze({
		get clientId() {
			throw Error("statewire: an HTTP caller has no client id");
		},
		auth: t.auth,
		claims: t.claims,
		isConnected: !0
	}), i = ii((e, t) => n.submit({
		method: e,
		params: t,
		caller: r
	}));
	return sc.set(i, {
		host: n,
		caller: r
	}), i;
}, sc = /* @__PURE__ */ new WeakMap(), cc = /* @__PURE__ */ new WeakMap(), lc = /* @__PURE__ */ new WeakSet(), uc = (e) => {
	let t = new Response(null, {
		status: 200,
		headers: { "statewire-upgrade": "1" }
	});
	return cc.set(t, e), t;
}, W = () => {
	let e = new Response(null, { status: 404 });
	return lc.add(e), e;
}, dc = (e) => lc.has(e), fc = new TextEncoder(), pc = (e) => typeof e == "string" ? fc.encode(e) : e, mc = (e) => e.map((e) => (e >>> 0).toString(16).padStart(8, "0")).join(""), hc = (e) => {
	let t = e.length * 8, n = new Uint8Array((e.length + 8 >> 6) + 1 << 6);
	n.set(e), n[e.length] = 128;
	let r = new DataView(n.buffer);
	return r.setUint32(n.length - 8, Math.floor(t / 4294967296)), r.setUint32(n.length - 4, t >>> 0), r;
}, gc = [
	0x428a2f98,
	0x71374491,
	0xb5c0fbcf,
	0xe9b5dba5,
	961987163,
	0x59f111f1,
	0x923f82a4,
	0xab1c5ed5,
	0xd807aa98,
	310598401,
	607225278,
	0x550c7dc3,
	0x72be5d74,
	0x80deb1fe,
	0x9bdc06a7,
	0xc19bf174,
	0xe49b69c1,
	0xefbe4786,
	0xfc19dc6,
	604807628,
	770255983,
	0x4a7484aa,
	0x5cb0a9dc,
	0x76f988da,
	0x983e5152,
	0xa831c66d,
	0xb00327c8,
	0xbf597fc7,
	0xc6e00bf3,
	0xd5a79147,
	0x6ca6351,
	338241895,
	666307205,
	773529912,
	0x4d2c6dfc,
	0x53380d13,
	0x650a7354,
	0x766a0abb,
	0x81c2c92e,
	0x92722c85,
	0xa2bfe8a1,
	0xa81a664b,
	0xc24b8b70,
	0xc76c51a3,
	0xd192e819,
	0xd6990624,
	0xf40e3585,
	275423344,
	430227734,
	506948616,
	659060556,
	883997877,
	958139571,
	0x4ed8aa4a,
	0x5b9cca4f,
	0x682e6ff3,
	0x748f82ee,
	0x78a5636f,
	0x84c87814,
	0x8cc70208,
	0x90befffa,
	0xa4506ceb,
	0xbef9a3f7,
	0xc67178f2
], G = (e, t) => e >>> t | e << 32 - t, _c = (e) => {
	let t = hc(pc(e)), n = [
		0x6a09e667,
		0xbb67ae85,
		0x3c6ef372,
		0xa54ff53a,
		0x510e527f,
		0x9b05688c,
		528734635,
		0x5be0cd19
	], r = Array(64);
	for (let e = 0; e < t.byteLength; e += 64) {
		for (let n = 0; n < 16; n++) r[n] = t.getUint32(e + n * 4);
		for (let e = 16; e < 64; e++) {
			let t = G(r[e - 15], 7) ^ G(r[e - 15], 18) ^ r[e - 15] >>> 3, n = G(r[e - 2], 17) ^ G(r[e - 2], 19) ^ r[e - 2] >>> 10;
			r[e] = r[e - 16] + t + r[e - 7] + n | 0;
		}
		let [i, a, o, s, c, l, u, d] = n;
		for (let e = 0; e < 64; e++) {
			let t = G(c, 6) ^ G(c, 11) ^ G(c, 25), n = c & l ^ ~c & u, f = d + t + n + gc[e] + r[e] | 0, p = (G(i, 2) ^ G(i, 13) ^ G(i, 22)) + (i & a ^ i & o ^ a & o) | 0;
			d = u, u = l, l = c, c = s + f | 0, s = o, o = a, a = i, i = f + p | 0;
		}
		n[0] = n[0] + i | 0, n[1] = n[1] + a | 0, n[2] = n[2] + o | 0, n[3] = n[3] + s | 0, n[4] = n[4] + c | 0, n[5] = n[5] + l | 0, n[6] = n[6] + u | 0, n[7] = n[7] + d | 0;
	}
	return n;
}, vc = (e) => mc(_c(e)), yc = (e) => {
	let t = _c(e), n = /* @__PURE__ */ new Uint8Array(32), r = new DataView(n.buffer);
	return t.forEach((e, t) => r.setUint32(t * 4, e)), n;
}, bc = (e, t) => {
	if (e.length !== t.length) return !1;
	let n = 0;
	for (let r = 0; r < e.length; r++) n |= e[r] ^ t[r];
	return n === 0;
}, xc = new TextEncoder(), Sc = new TextDecoder(), Cc = new TextDecoder("utf-8", { fatal: !0 });
function wc(...e) {
	let t = e.reduce((e, { length: t }) => e + t, 0), n = new Uint8Array(t), r = 0;
	for (let t of e) n.set(t, r), r += t.length;
	return n;
}
var Tc = /[^\x00-\x7f]/;
function Ec(e) {
	if (typeof e == "string" && e.length >= 128) {
		if (Tc.test(e)) throw TypeError("non-ASCII string encountered in encode()");
		return xc.encode(e);
	}
	let t = new Uint8Array(e.length);
	for (let n = 0; n < e.length; n++) {
		let r = e.charCodeAt(n);
		if (r > 127) throw TypeError("non-ASCII string encountered in encode()");
		t[n] = r;
	}
	return t;
}
function Dc(e, t = !1) {
	if (Uint8Array.fromBase64) return Uint8Array.fromBase64(e, { alphabet: t ? "base64url" : "base64" });
	if (t) {
		if (e.includes("+") || e.includes("/")) throw TypeError("Invalid base64url");
		e = e.replace(/-/g, "+").replace(/_/g, "/");
	}
	let n = atob(e), r = new Uint8Array(n.length);
	for (let e = 0; e < n.length; e++) r[e] = n.charCodeAt(e);
	return r;
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/util/errors.js
var K = class extends Error {
	static code = "ERR_JOSE_GENERIC";
	code = "ERR_JOSE_GENERIC";
	constructor(e, t) {
		super(e, t), this.name = this.constructor.name, Error.captureStackTrace?.(this, this.constructor);
	}
}, Oc = class extends K {
	static code = "ERR_JWT_CLAIM_VALIDATION_FAILED";
	code = "ERR_JWT_CLAIM_VALIDATION_FAILED";
	claim;
	reason;
	payload;
	constructor(e, t, n = "unspecified", r = "unspecified") {
		super(e, { cause: {
			claim: n,
			reason: r,
			payload: t
		} }), this.claim = n, this.reason = r, this.payload = t;
	}
}, kc = class extends K {
	static code = "ERR_JWT_EXPIRED";
	code = "ERR_JWT_EXPIRED";
	claim;
	reason;
	payload;
	constructor(e, t, n = "unspecified", r = "unspecified") {
		super(e, { cause: {
			claim: n,
			reason: r,
			payload: t
		} }), this.claim = n, this.reason = r, this.payload = t;
	}
}, Ac = class extends K {
	static code = "ERR_JOSE_ALG_NOT_ALLOWED";
	code = "ERR_JOSE_ALG_NOT_ALLOWED";
}, jc = class extends K {
	static code = "ERR_JOSE_NOT_SUPPORTED";
	code = "ERR_JOSE_NOT_SUPPORTED";
}, q = class extends K {
	static code = "ERR_JWS_INVALID";
	code = "ERR_JWS_INVALID";
}, J = class extends K {
	static code = "ERR_JWT_INVALID";
	code = "ERR_JWT_INVALID";
}, Mc = class extends K {
	static code = "ERR_JWKS_INVALID";
	code = "ERR_JWKS_INVALID";
}, Nc = class extends K {
	static code = "ERR_JWKS_NO_MATCHING_KEY";
	code = "ERR_JWKS_NO_MATCHING_KEY";
	constructor(e = "no applicable key found in the JSON Web Key Set", t) {
		super(e, t);
	}
}, Pc = class extends K {
	[Symbol.asyncIterator] = async function* () {};
	static code = "ERR_JWKS_MULTIPLE_MATCHING_KEYS";
	code = "ERR_JWKS_MULTIPLE_MATCHING_KEYS";
	constructor(e = "multiple matching keys found in the JSON Web Key Set", t) {
		super(e, t);
	}
}, Fc = class extends K {
	static code = "ERR_JWKS_TIMEOUT";
	code = "ERR_JWKS_TIMEOUT";
	constructor(e = "request timed out", t) {
		super(e, t);
	}
}, Ic = class extends K {
	static code = "ERR_JWS_SIGNATURE_VERIFICATION_FAILED";
	code = "ERR_JWS_SIGNATURE_VERIFICATION_FAILED";
	constructor(e = "signature verification failed", t) {
		super(e, t);
	}
}, Lc = "The input to be decoded is not correctly encoded.";
function Rc(e) {
	try {
		return Dc(typeof e == "string" ? e : Sc.decode(e), !0);
	} catch (e) {
		throw TypeError(Lc, { cause: e });
	}
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/validate.js
function zc(e) {
	if (typeof e != "object" || !e || Object.prototype.toString.call(e) !== "[object Object]") return !1;
	let t = Object.getPrototypeOf(e);
	return t === null || Object.getPrototypeOf(t) === null;
}
function Bc(e) {
	return zc(e) && Array.isArray(e.keys) && Array.from(e.keys).every(zc);
}
function Vc(...e) {
	let t = /* @__PURE__ */ new Set();
	for (let n of e) if (n) for (let e of Object.keys(n)) {
		if (t.has(e)) return !1;
		t.add(e);
	}
	return !0;
}
function Hc(e, t, n) {
	try {
		return Rc(e);
	} catch (e) {
		throw new n(`Failed to base64url decode the ${t}`, { cause: e });
	}
}
function Uc(e, t, n) {
	try {
		return Ec(e);
	} catch (e) {
		throw new n(`The ${t} is not a valid base64url string`, { cause: e });
	}
}
function Wc(e, t, n) {
	let r;
	try {
		r = JSON.parse(Cc.decode(Rc(e)));
	} catch (e) {
		throw new t(n, { cause: e });
	}
	if (!zc(r)) throw new t(n);
	return r;
}
var Gc = {
	__proto__: null,
	b64: !0
};
function Kc(e, t) {
	if (t !== void 0 && (!Array.isArray(t) || t.some((e) => typeof e != "string"))) throw TypeError(`"${e}" option must be an array of strings`);
	return t === void 0 ? void 0 : new Set(t);
}
function qc(e, t, n, r, i) {
	if (i.crit !== void 0 && r?.crit === void 0) throw new e("\"crit\" (Critical) Header Parameter MUST be integrity protected");
	if (!r || r.crit === void 0) return [];
	if (!Array.isArray(r.crit) || r.crit.length === 0 || r.crit.some((e) => typeof e != "string" || e.length === 0)) throw new e("\"crit\" (Critical) Header Parameter MUST be an array of non-empty strings when present");
	let a = n === void 0 ? t : {
		__proto__: null,
		...n,
		...t
	};
	for (let t of r.crit) {
		if (!(t in a)) throw new jc(`Extension Header Parameter "${t}" is not recognized`);
		if (!Object.hasOwn(i, t) || i[t] === void 0) throw new e(`Extension Header Parameter "${t}" is missing`);
		if (a[t] && (!Object.hasOwn(r, t) || r[t] === void 0)) throw new e(`Extension Header Parameter "${t}" MUST be integrity protected`);
	}
	return r.crit;
}
function Jc(e, t) {
	if (t.includes("b64")) {
		let t = e.b64;
		if (typeof t != "boolean") throw new q("The \"b64\" (base64url-encode payload) Header Parameter must be a boolean");
		return t;
	}
	return !0;
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/key.js
var Yc = (e) => e[Symbol.toStringTag], Xc = (e, t, n) => {
	let { alg: r } = e;
	if (t.use !== void 0) {
		let e = n === "sign" || n === "verify" ? "sig" : "enc";
		if (t.use !== e) throw TypeError(`Invalid key for this operation, its "use" must be "${e}" when present`);
	}
	if (t.kty === "AKP" && t.alg === void 0) throw TypeError("missing \"alg\" (Algorithm) Parameter value");
	if (t.alg !== void 0 && t.alg !== r) throw TypeError(`Invalid key for this operation, its "alg" must be "${r}" when present`);
	if (Array.isArray(t.key_ops)) {
		let r = n === "encrypt" || n === "decrypt" ? e.ops?.[n === "encrypt" ? 0 : 1] : n;
		if (r && !t.key_ops.includes(r)) throw TypeError(`Invalid key for this operation, its "key_ops" must include "${r}" when present`);
	}
};
async function Zc(e, t, n) {
	let { alg: r, secret: i } = e, a = n === "decrypt" || n === "sign";
	if (i && t instanceof Uint8Array) return t;
	let o, s;
	if (zc(t)) {
		if (o = ul(t), typeof o.kty != "string") throw il(r, t, i);
		if (!(i ? o.kty === "oct" && typeof o.k == "string" : o.kty !== "oct" && (a ? o.kty === "AKP" && typeof o.priv == "string" || typeof o.d == "string" : o.d === void 0 && o.priv === void 0))) throw TypeError(i ? "JSON Web Key for symmetric algorithms must have JWK \"kty\" (Key Type) equal to \"oct\" and the JWK \"k\" (Key Value) present" : `JSON Web Key for this operation must be a ${a ? "private" : "public"} JWK`);
		if (Xc(e, o, n), o.kty === "oct") return Rc(o.k);
		if (!Object.isFrozen(t)) {
			let { key_ops: e } = t;
			Array.isArray(e) && Object.freeze(e), Object.freeze(t);
		}
	} else {
		if (!nl(t)) throw il(r, t, i);
		let e = i ? "secret" : a ? "private" : "public";
		if (t.type !== e && (i || [
			"secret",
			"public",
			"private"
		].includes(t.type))) throw TypeError(`${Yc(t)} instances must be of type "${e}" for the ${r} algorithm`);
		if (el(t)) return t;
		if (s = t, s.type === "secret") return s.export();
	}
	Qc ||= /* @__PURE__ */ new WeakMap();
	let c = t, l = Qc.get(c);
	if (l?.[r]) return l[r];
	if (l || Qc.set(c, l = {}), s && typeof s.toCryptoKey == "function") {
		let t = s.type === "public", n = $c[s.asymmetricKeyDetails?.namedCurve], i = e.resolve?.({
			crv: n,
			asymmetricKeyType: s.asymmetricKeyType
		}) ?? e.subtle;
		return l[r] = s.toCryptoKey(i, t, e.usages[+!t]);
	}
	return o ??= s.export({ format: "jwk" }), o.alg = r, l[r] = await fl(e, o);
}
var Qc, $c = {
	__proto__: null,
	prime256v1: "P-256",
	secp384r1: "P-384",
	secp521r1: "P-521"
}, el = (e) => {
	if (e?.[Symbol.toStringTag] === "CryptoKey") return !0;
	try {
		return e instanceof CryptoKey;
	} catch {
		return !1;
	}
}, tl = (e) => e?.[Symbol.toStringTag] === "KeyObject", nl = (e) => el(e) || tl(e);
function rl(e, t, ...n) {
	if (n.length > 2) {
		let t = n.pop();
		e += `one of type ${n.join(", ")}, or ${t}.`;
	} else n.length === 2 ? e += `one of type ${n[0]} or ${n[1]}.` : e += `of type ${n[0]}.`;
	return t == null ? e += ` Received ${t}` : typeof t == "function" && t.name ? e += ` Received function ${t.name}` : typeof t == "object" && t && t.constructor?.name && (e += ` Received an instance of ${t.constructor.name}`), e;
}
function il(e, t, n) {
	let r = [
		"CryptoKey",
		"KeyObject",
		"JSON Web Key"
	];
	return n && r.push("Uint8Array"), TypeError(rl(`Key for the ${e} algorithm must be `, t, ...r));
}
var al = (e, t = "algorithm.name") => /* @__PURE__ */ TypeError(`CryptoKey does not support this operation, its ${t} must be ${e}`);
function ol(e, t) {
	if (t && !e.usages.includes(t)) throw TypeError(`CryptoKey does not support this operation, its usages must include ${t}.`);
}
function sl(e, t) {
	let { modulusLength: n } = t.algorithm;
	if (typeof n != "number" || n < 2048) throw TypeError(`${e} requires key modulusLength to be 2048 bits or larger`);
}
function cl(e, t, n) {
	let r = e.algorithm;
	if (r.name !== t.name) throw al(t.name);
	if (t.hash && r.hash?.name !== t.hash) throw al(t.hash, "algorithm.hash");
	if (t.namedCurve && r.namedCurve !== t.namedCurve) throw al(t.namedCurve, "algorithm.namedCurve");
	if (t.length !== void 0 && r.length !== t.length) throw al(t.length, "algorithm.length");
	ol(e, n);
}
function ll(e) {
	return {
		__proto__: null,
		...e
	};
}
function ul(e) {
	let t = ll(e);
	if (t.ext !== void 0 && typeof t.ext != "boolean") throw TypeError("\"ext\" (Extractable) Parameter must be a boolean");
	if (t.key_ops !== void 0) {
		let e = t.key_ops, n = Array.isArray(e) ? [...e] : void 0;
		if (!n || n.some((e) => typeof e != "string") || new Set(n).size !== n.length) throw TypeError("\"key_ops\" (Key Operations) Parameter must be an array of unique strings");
		t.key_ops = n;
	}
	return t;
}
function dl(e) {
	if (e !== void 0 && typeof e != "boolean") throw TypeError("\"extractable\" option must be a boolean");
	return e;
}
async function fl(e, t, n) {
	if (!e.kty.includes(t.kty)) throw new jc("Invalid or unsupported JWK \"alg\" (Algorithm) Parameter value");
	let r = e.resolve?.({
		kty: t.kty,
		crv: t.crv
	}) ?? e.subtle, i = !!(t.d || t.priv), a = {
		...t,
		ext: n ?? t.ext
	};
	return a.kty !== "AKP" && delete a.alg, delete a.use, crypto.subtle.importKey("jwk", a, r, a.ext ?? !i, t.key_ops ?? e.usages[+!!i]);
}
async function pl(e, t, n, r = !1) {
	return e instanceof Uint8Array && (e = await crypto.subtle.importKey("raw", e, t, r, [n])), cl(e, t, n), e;
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/key_descriptor.js
function ml(e) {
	let t = { __proto__: null };
	for (let n in e) t[n] = {
		...e[n],
		alg: n
	};
	return t;
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/jwe_algorithms.js
var hl = [["encrypt", "wrapKey"], ["decrypt", "unwrapKey"]], gl = [[], ["deriveBits"]], _l = [[], []];
function vl(e) {
	return {
		kty: ["RSA"],
		mode: "key-encryption",
		subtle: {
			name: "RSA-OAEP",
			hash: `SHA-${e}`
		},
		usages: hl,
		ops: ["wrapKey", "unwrapKey"]
	};
}
function yl(e) {
	return {
		kty: ["EC", "OKP"],
		rawKeyFormats: ["raw"],
		mode: e,
		subtle: { name: "ECDH" },
		resolve: ({ kty: e, crv: t, asymmetricKeyType: n }) => {
			if (t === "X25519" || n === "x25519") return { name: "X25519" };
			if (e === "OKP") throw new jc("Invalid or unsupported JWK \"alg\" (Algorithm) Parameter value");
			return {
				name: "ECDH",
				namedCurve: t
			};
		},
		usages: gl,
		ops: [void 0, "deriveBits"]
	};
}
function bl(e, t = !1) {
	return {
		kty: ["oct"],
		mode: "key-wrapping",
		secret: !0,
		subtle: {
			name: t ? "AES-GCM" : "AES-KW",
			length: e
		},
		usages: _l,
		ops: t ? ["encrypt", "decrypt"] : ["wrapKey", "unwrapKey"]
	};
}
function xl() {
	return {
		kty: ["oct"],
		mode: "key-wrapping",
		secret: !0,
		subtle: { name: "PBKDF2" },
		usages: _l,
		ops: ["deriveBits", "deriveBits"]
	};
}
var Sl = ml({
	dir: {
		kty: ["oct"],
		mode: "direct-encryption",
		secret: !0,
		subtle: { name: "AES-GCM" },
		usages: _l,
		ops: ["encrypt", "decrypt"]
	},
	"RSA-OAEP": vl(1),
	"RSA-OAEP-256": vl(256),
	"RSA-OAEP-384": vl(384),
	"RSA-OAEP-512": vl(512),
	"ECDH-ES": yl("direct-key-agreement"),
	"ECDH-ES+A128KW": yl("key-agreement-with-key-wrapping"),
	"ECDH-ES+A192KW": yl("key-agreement-with-key-wrapping"),
	"ECDH-ES+A256KW": yl("key-agreement-with-key-wrapping"),
	A128KW: bl(128),
	A192KW: bl(192),
	A256KW: bl(256),
	A128GCMKW: bl(128, !0),
	A192GCMKW: bl(192, !0),
	A256GCMKW: bl(256, !0),
	"PBES2-HS256+A128KW": xl(),
	"PBES2-HS384+A192KW": xl(),
	"PBES2-HS512+A256KW": xl()
}), Cl = ["encrypt", "decrypt"];
function wl(e, t = !1) {
	return {
		kty: ["oct"],
		secret: !0,
		subtle: {
			name: t ? "AES-CBC" : "AES-GCM",
			length: e
		},
		usages: _l,
		ops: Cl,
		cekBits: e,
		ivBits: t ? 128 : 96,
		cbc: t
	};
}
ml({
	A128GCM: wl(128),
	A192GCM: wl(192),
	A256GCM: wl(256),
	"A128CBC-HS256": wl(256, !0),
	"A192CBC-HS384": wl(384, !0),
	"A256CBC-HS512": wl(512, !0)
});
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/jws_algorithms.js
var Tl = [["verify"], ["sign"]];
function El(e) {
	let t = {
		name: "HMAC",
		hash: `SHA-${e}`
	};
	return {
		kty: ["oct"],
		secret: !0,
		subtle: t,
		signing: t,
		usages: Tl
	};
}
function Dl(e, t) {
	let n = {
		name: t ? "RSA-PSS" : "RSASSA-PKCS1-v1_5",
		hash: `SHA-${e}`
	};
	return {
		kty: ["RSA"],
		subtle: n,
		signing: t ? {
			...n,
			saltLength: t
		} : n,
		usages: Tl,
		minRsaBits: 2048
	};
}
function Ol(e, t) {
	return {
		kty: ["EC"],
		crv: e,
		rawKeyFormats: ["raw"],
		subtle: {
			name: "ECDSA",
			namedCurve: e
		},
		signing: {
			name: "ECDSA",
			hash: `SHA-${t}`
		},
		usages: Tl
	};
}
function kl() {
	let e = { name: "Ed25519" };
	return {
		kty: ["OKP"],
		crv: "Ed25519",
		rawKeyFormats: ["raw"],
		subtle: e,
		signing: e,
		usages: Tl
	};
}
function Al(e) {
	let t = { name: `ML-DSA-${e}` };
	return {
		kty: ["AKP"],
		rawKeyFormats: ["raw-public", "raw-seed"],
		subtle: t,
		signing: t,
		usages: Tl
	};
}
var jl = ml({
	HS256: El(256),
	HS384: El(384),
	HS512: El(512),
	RS256: Dl(256),
	RS384: Dl(384),
	RS512: Dl(512),
	PS256: Dl(256, 32),
	PS384: Dl(384, 48),
	PS512: Dl(512, 64),
	ES256: Ol("P-256", 256),
	ES384: Ol("P-384", 384),
	ES512: Ol("P-521", 512),
	EdDSA: kl(),
	Ed25519: kl(),
	"ML-DSA-44": Al(44),
	"ML-DSA-65": Al(65),
	"ML-DSA-87": Al(87)
});
function Ml(e) {
	let t = typeof e == "string" ? jl[e] : void 0;
	if (!t) throw new jc(`alg ${e} is not supported either by JOSE or your javascript runtime`);
	return t;
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/jws_verify.js
function Nl(e) {
	return [e && Kc("algorithms", e.algorithms), e?.crit];
}
function Pl(e) {
	return e === void 0 ? {} : Wc(e, q, "JWS Protected Header is invalid");
}
function Fl(e) {
	try {
		return Ec(e);
	} catch (e) {
		throw new q("JWS Compact Serialization payload must use only ASCII characters", { cause: e });
	}
}
async function Il(e, t, n, r, i) {
	let { protected: a, header: o, payload: s } = e, c = i ?? Pl(a);
	if (!Vc(c, o)) throw new q("JWS Protected and JWS Unprotected Header Parameter names must be disjoint");
	let l = {
		...c,
		...o
	}, u = Jc(c, qc(q, Gc, t[1], c, l)), { alg: d } = l;
	if (typeof d != "string" || !d) throw new q("JWS \"alg\" (Algorithm) Header Parameter missing or invalid");
	if (t[0] && !t[0].has(d)) throw new Ac("\"alg\" (Algorithm) Header Parameter value not allowed");
	if (u) {
		if (typeof s != "string") throw new q("JWS Payload must be a string");
	} else if (typeof s != "string" && !(s instanceof Uint8Array)) throw new q("JWS Payload must be a string or an Uint8Array instance");
	let f = u || typeof s != "string" ? s : r(s), p = !1;
	typeof n == "function" && (n = await n(structuredClone(c), structuredClone(e)), p = !0);
	let m = Ml(d), h = wc(a === void 0 ? /* @__PURE__ */ new Uint8Array() : Ec(a), Ec("."), typeof f == "string" ? t[2] ??= Uc(f, "payload", q) : f), g = Hc(e.signature, "signature", q), _ = await Zc(m, n, "verify"), v = await pl(_, m.subtle, "verify");
	m.minRsaBits && sl(m.alg, v);
	let y = !1;
	try {
		y = await crypto.subtle.verify(m.signing, v, g, h);
	} catch (e) {
		throw new Ic(void 0, { cause: e });
	}
	if (!y) throw new Ic();
	let b = { payload: typeof f == "string" ? Hc(f, "payload", q) : f };
	return a !== void 0 && (b.protectedHeader = c), o !== void 0 && (b.unprotectedHeader = o), p ? [{
		...b,
		key: _
	}, u] : [b, u];
}
async function Ll(e, t, n) {
	if (e instanceof Uint8Array && (e = Sc.decode(e)), typeof e != "string") throw new q("Compact JWS must be a string or Uint8Array");
	let { 0: r, 1: i, 2: a, length: o } = e.split(".");
	if (o !== 3) throw new q("Invalid Compact JWS");
	return Il({
		payload: i,
		protected: r,
		signature: a
	}, t, n, Fl);
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/jwt_claims_set.js
var Rl = (e) => Math.floor(e.getTime() / 1e3), zl = {
	s: 1,
	m: 60,
	h: 3600,
	d: 86400,
	w: 604800,
	y: 31557600
}, Bl = /^(\+|\-)? ?(\d+|\d+\.\d+) ?(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)(?: (ago|from now))?$/i, Vl = "check_failed";
function Hl() {
	throw TypeError("Invalid time period format");
}
function Ul(e) {
	typeof e != "string" && Hl();
	let t = Bl.exec(e);
	(!t || t[4] && t[1]) && Hl();
	let n = parseFloat(t[2]), r = Math.round(n * zl[t[3][0].toLowerCase()]);
	return Number.isFinite(r) || Hl(), t[1] === "-" || t[4]?.toLowerCase() === "ago" ? -r : r;
}
function Wl(e, t) {
	if (!Number.isFinite(t)) throw TypeError(`Invalid ${e} input`);
	return t;
}
var Gl = (e) => {
	let t = e.toLowerCase();
	return e.includes("/") ? t : `application/${t}`;
}, Kl = (e, t) => {
	if (typeof t == "string") t = [t];
	else if (!Array.isArray(t)) return !1;
	return typeof e == "string" ? t.includes(e) : Array.isArray(e) ? t.some((t) => typeof t == "string" && e.includes(t)) : !1;
};
function ql(e, t, n = !1) {
	let r = e[t];
	if (r !== void 0 || n) {
		if (typeof r != "number") throw new Oc(`"${t}" claim must be a number`, e, t, "invalid");
		return r;
	}
}
function Jl(e, t) {
	throw new Oc(`unexpected "${t}" claim value`, e, t, Vl);
}
function Yl(e, t, n = {}) {
	let r;
	try {
		r = JSON.parse(Cc.decode(t));
	} catch (e) {
		throw new J("JWT Claims Set must be a top-level JSON object", { cause: e });
	}
	if (!zc(r)) throw new J("JWT Claims Set must be a top-level JSON object");
	let { typ: i } = n;
	if (i !== void 0 && (typeof e.typ != "string" || Gl(e.typ) !== Gl(i))) throw new Oc("unexpected \"typ\" JWT header value", r, "typ", Vl);
	let { requiredClaims: a = [], issuer: o, subject: s, audience: c, maxTokenAge: l } = n, u = [...a];
	l !== void 0 && u.push("iat"), c !== void 0 && u.push("aud"), s !== void 0 && u.push("sub"), o !== void 0 && u.push("iss");
	for (let e of new Set(u.reverse())) if (!Object.hasOwn(r, e)) throw new Oc(`missing required "${e}" claim`, r, e, "missing");
	o !== void 0 && !(Array.isArray(o) ? o : [o]).includes(r.iss) && Jl(r, "iss"), s !== void 0 && r.sub !== s && Jl(r, "sub"), c !== void 0 && !Kl(r.aud, c) && Jl(r, "aud");
	let { clockTolerance: d } = n, f = 0;
	if (typeof d == "string") f = Ul(d);
	else if (d !== void 0) {
		if (typeof d != "number") throw TypeError("Invalid clockTolerance option type");
		f = d;
	}
	if (Wl("clockTolerance option", f), f < 0) throw TypeError("Invalid clockTolerance option input");
	let { currentDate: p } = n, m = Wl("currentDate option", Rl(p === void 0 ? /* @__PURE__ */ new Date() : p)), h = ql(r, "iat", l !== void 0), g = ql(r, "nbf");
	if (g !== void 0 && g > m + f) throw new Oc("\"nbf\" claim timestamp check failed", r, "nbf", Vl);
	let _ = ql(r, "exp");
	if (_ !== void 0 && _ <= m - f) throw new kc("\"exp\" claim timestamp check failed", r, "exp", Vl);
	if (l !== void 0) {
		let e = m - h, t = Wl("maxTokenAge option", typeof l == "number" ? l : Ul(l));
		if (t < 0) throw TypeError("Invalid maxTokenAge option input");
		if (e - f > t) throw new kc("\"iat\" claim timestamp check failed (too far in the past)", r, "iat", Vl);
		if (e < -f) throw new Oc("\"iat\" claim timestamp check failed (it should be in the past)", r, "iat", Vl);
	}
	return r;
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/jwt/verify.js
async function Xl(e, t, n) {
	let [r, i] = await Ll(e, Nl(n), t);
	if (!i) throw new J("JWTs MUST NOT use unencoded payload");
	let a = Yl(r.protectedHeader, r.payload, n);
	return {
		...r,
		payload: a
	};
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/key_algorithm.js
var Zl = "\"alg\" (Algorithm)";
function Ql(e = "JWK \"alg\" (Algorithm) Parameter") {
	throw new jc(`Invalid or unsupported ${e} value`);
}
function $l(e, t) {
	return (typeof e == "string" ? jl[e] ?? Sl[e] : void 0) ?? Ql(t);
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/lib/asn1.js
var eu = (e, t) => {
	if (e.byteLength !== t.length) return !1;
	for (let n = 0; n < e.byteLength; n++) if (e[n] !== t[n]) return !1;
	return !0;
}, tu = (e) => ({
	data: e,
	pos: 0
}), nu = (e) => {
	let t = e.data[e.pos++];
	if (t === void 0) throw Error("Unexpected end of ASN.1 input");
	return t;
}, ru = (e) => {
	let t = nu(e);
	if (t & 128) {
		let n = t & 127, r = 0;
		for (let t = 0; t < n; t++) r = r << 8 | nu(e);
		return r;
	}
	return t;
}, iu = (e, t, n) => {
	if (nu(e) !== t) throw Error(n);
}, au = (e, t) => {
	if (t < 0 || e.pos + t > e.data.length) throw Error("Unexpected end of ASN.1 input");
	let n = e.data.subarray(e.pos, e.pos + t);
	return e.pos += t, n;
}, ou = (e) => (iu(e, 6, "Expected algorithm OID"), au(e, ru(e)));
function su(e, t) {
	if (iu(e, 48, `Invalid ${t === "spki" ? "SPKI" : "PKCS#8"} structure`), ru(e), t === "pkcs8") {
		iu(e, 2, "Expected version field");
		let t = ru(e);
		e.pos += t;
	}
	iu(e, 48, "Expected algorithm identifier"), ru(e);
}
var cu = (e) => {
	let t = ou(e);
	if (eu(t, [
		43,
		101,
		110
	])) return "X25519";
	if (!eu(t, [
		42,
		134,
		72,
		206,
		61,
		2,
		1
	])) throw Error("Unsupported key algorithm");
	iu(e, 6, "Expected curve OID");
	let n = au(e, ru(e));
	if (eu(n, [
		42,
		134,
		72,
		206,
		61,
		3,
		1,
		7
	])) return "P-256";
	if (eu(n, [
		43,
		129,
		4,
		0,
		34
	])) return "P-384";
	if (eu(n, [
		43,
		129,
		4,
		0,
		35
	])) return "P-521";
	throw Error("Unsupported named curve");
}, lu = async (e, t, n, r) => {
	let i = dl(r?.extractable), a = $l(n, Zl);
	a.secret && Ql("\"alg\" (Algorithm)");
	let o = e === "spki", s;
	if (a.resolve) try {
		let n = tu(t);
		su(n, e), s = a.resolve({ crv: cu(n) });
	} catch (e) {
		throw new jc("Invalid or unsupported key format", { cause: e });
	}
	else s = a.subtle;
	return crypto.subtle.importKey(e, t, s, i ?? o, a.usages[+!o]);
}, uu = (e, t) => Dc(e.replace(t, "")), du = (e, t, n) => lu("spki", uu(e, /(?:-----(?:BEGIN|END) PUBLIC KEY-----|\s)/g), t, n);
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/jwks/local.js
function fu(e, t, n, r) {
	let { kty: i, key_ops: a, ext: o, kid: s, alg: c, use: l, crv: u } = e;
	return (o === void 0 || typeof o == "boolean") && (a === void 0 || Array.isArray(a) && a.every((e, t) => typeof e == "string" && a.indexOf(e) === t) && a.includes("verify")) && t.kty.includes(i) && (r === void 0 || typeof r == "string" && r === s) && (c === void 0 ? i !== "AKP" : n === c) && (l === void 0 || l === "sig") && (!t.crv || u === t.crv);
}
async function pu(e, t, n) {
	let r = e.get(t) || e.set(t, {}).get(t), { alg: i } = n;
	if (r[i] === void 0) {
		let e = fl(n, t, !0).then((e) => {
			if (e.type !== "public") throw new Mc("JSON Web Key Set members must be public keys");
			return r[i] = e, e;
		}).catch((t) => {
			throw r[i] === e && delete r[i], t;
		});
		r[i] = e;
	}
	return r[i];
}
function mu(e) {
	let t;
	try {
		t = structuredClone(e);
	} catch (e) {
		throw new Mc("JSON Web Key Set malformed", { cause: e });
	}
	if (!Bc(t)) throw new Mc("JSON Web Key Set malformed");
	let n = t.keys.map((e) => {
		let t = ll(e);
		return Array.isArray(t.key_ops) && (t.key_ops = [...t.key_ops]), t;
	}), r = /* @__PURE__ */ new WeakMap();
	return Object.defineProperty(async (e, i) => {
		let { alg: a, kid: o } = {
			...e,
			...i?.header
		}, s = typeof a == "string" ? jl[a] : void 0;
		if (!s || s.secret) throw new jc("Unsupported \"alg\" value for a JSON Web Key Set");
		let c = t.keys.filter((e, t) => fu(n[t], s, a, o)), { 0: l, length: u } = c;
		if (!u) throw new Nc();
		if (u !== 1) {
			let e = new Pc();
			throw e[Symbol.asyncIterator] = async function* () {
				for (let e of c) try {
					yield await pu(r, e, s);
				} catch {}
			}, e;
		}
		return pu(r, l, s);
	}, "jwks", { value: () => structuredClone(t) });
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/jwks/remote.js
function hu() {
	return typeof WebSocketPair < "u" || typeof navigator < "u" && navigator.userAgent === "Cloudflare-Workers" || typeof EdgeRuntime < "u" && EdgeRuntime === "vercel";
}
var gu;
typeof navigator < "u" && navigator.userAgent?.startsWith?.("Mozilla/5.0 ") || (gu = "jose/v6.3.1");
var _u = /* @__PURE__ */ Symbol();
async function vu(e, t, n, r = fetch) {
	let i = await r(e, {
		method: "GET",
		signal: n,
		redirect: "manual",
		headers: t
	}).catch((e) => {
		throw e.name === "TimeoutError" ? new Fc(void 0, { cause: e }) : e;
	});
	if (i.status !== 200) throw new K("Expected 200 OK from the JSON Web Key Set HTTP response");
	try {
		return await i.json();
	} catch (e) {
		throw n.aborted ? new Fc(void 0, { cause: e }) : new K("Failed to parse the JSON Web Key Set HTTP response as JSON", { cause: e });
	}
}
var yu = /* @__PURE__ */ Symbol();
function bu(e, t) {
	return Number.isFinite(e) && Date.now() < e + t;
}
function xu(e, t, n) {
	if (Number.isNaN(e)) throw TypeError(`"${n}" option must not be NaN`);
	if (typeof e == "number" && e < 0) throw TypeError(`"${n}" option must not be negative`);
	return typeof e == "number" ? e : t;
}
function Su(e, t) {
	if (!(e instanceof URL)) throw TypeError("url must be an instance of URL");
	let n = new URL(e.href).href, r = t ?? {}, i = r.timeoutDuration;
	if (typeof i == "number" && (!Number.isInteger(i) || i < 0)) throw TypeError("\"timeoutDuration\" option must be a non-negative integer");
	let a = typeof i == "number" ? i : 5e3, o = xu(r.cooldownDuration, 3e4, "cooldownDuration"), s = xu(r.cacheMaxAge, 6e5, "cacheMaxAge"), c = new Headers(r.headers);
	gu && !c.has("User-Agent") && c.set("User-Agent", gu), c.has("accept") || c.set("accept", "application/json, application/jwk-set+json");
	let l = r[_u], u = r[yu], d, f, p = 0, m = 0, h;
	if (u && typeof u == "object") {
		let { uat: e, jwks: t } = u;
		bu(e, s) && Bc(t) && (d = e, h = mu(t));
	}
	let g = async () => {
		if (f && hu() && (f = void 0), !f) {
			let e = ++p, t = f = vu(n, c, AbortSignal.timeout(a), l).then((t) => {
				let n = mu(t);
				if (e <= m) return;
				h = n;
				let r = Date.now();
				u && (u.uat = r, u.jwks = t), d = r, m = e;
			}).finally(() => {
				f === t && (f = void 0);
			});
		}
		await f;
	};
	return Object.defineProperties(async (e, t) => {
		h && bu(d, s) || await g();
		try {
			return await h(e, t);
		} catch (n) {
			if (n instanceof Nc && !bu(d, o)) return await g(), h(e, t);
			throw n;
		}
	}, {
		coolingDown: {
			get: () => bu(d, o),
			enumerable: !0
		},
		fresh: {
			get: () => bu(d, s),
			enumerable: !0
		},
		reload: {
			value: g,
			enumerable: !0
		},
		reloading: {
			get: () => !!f,
			enumerable: !0
		},
		jwks: {
			value: () => h?.jwks(),
			enumerable: !0
		}
	});
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/key/import.js
async function Cu(e, t, n) {
	if (typeof e != "string" || e.indexOf("-----BEGIN PUBLIC KEY-----") !== 0) throw TypeError("\"spki\" must be SPKI formatted string");
	return du(e, t, n);
}
// node_modules/.pnpm/jose@6.3.1/node_modules/jose/dist/webapi/util/decode_jwt.js
function wu(e) {
	if (typeof e != "string") throw new J("JWTs must use Compact JWS serialization, JWT must be a string");
	let { 1: t, length: n } = e.split(".");
	if (n === 5) throw new J("Only JWTs using Compact JWS serialization can be decoded");
	if (n !== 3) throw new J("Invalid JWT");
	if (!t) throw new J("JWTs must contain a payload");
	let r;
	try {
		r = Rc(t);
	} catch (e) {
		throw new J("Failed to base64url decode the payload", { cause: e });
	}
	let i;
	try {
		i = JSON.parse(Cc.decode(r));
	} catch (e) {
		throw new J("Failed to parse the decoded payload as JSON", { cause: e });
	}
	if (!zc(i)) throw new J("Invalid JWT Claims Set");
	return i;
}
// node_modules/.pnpm/oauth4webapi@3.8.9/node_modules/oauth4webapi/build/index.js
var Tu;
typeof navigator < "u" && navigator.userAgent?.startsWith?.("Mozilla/5.0 ") || (Tu = "oauth4webapi/v3.8.9");
function Eu(e, t) {
	if (e == null) return !1;
	try {
		return e instanceof t || Object.getPrototypeOf(e)[Symbol.toStringTag] === t.prototype[Symbol.toStringTag];
	} catch {
		return !1;
	}
}
var Du = "ERR_INVALID_ARG_VALUE", Y = "ERR_INVALID_ARG_TYPE";
function X(e, t, n) {
	let r = TypeError(e, { cause: n });
	return Object.assign(r, { code: t }), r;
}
var Ou = Symbol(), ku = Symbol(), Au = Symbol(), ju = Symbol(), Mu = Symbol(), Nu = new TextEncoder(), Pu = new TextDecoder();
function Fu(e) {
	return typeof e == "string" ? Nu.encode(e) : Pu.decode(e);
}
var Iu;
if (Uint8Array.prototype.toBase64) Iu = (e) => (e instanceof ArrayBuffer && (e = new Uint8Array(e)), e.toBase64({
	alphabet: "base64url",
	omitPadding: !0
}));
else {
	let e = 32768;
	Iu = (t) => {
		t instanceof ArrayBuffer && (t = new Uint8Array(t));
		let n = [];
		for (let r = 0; r < t.byteLength; r += e) n.push(String.fromCharCode.apply(null, t.subarray(r, r + e)));
		return btoa(n.join("")).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
	};
}
var Lu = Uint8Array.fromBase64 ? (e) => {
	try {
		return Uint8Array.fromBase64(e, { alphabet: "base64url" });
	} catch (e) {
		throw X("The input to be decoded is not correctly encoded.", Du, e);
	}
} : (e) => {
	try {
		let t = atob(e.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "")), n = new Uint8Array(t.length);
		for (let e = 0; e < t.length; e++) n[e] = t.charCodeAt(e);
		return n;
	} catch (e) {
		throw X("The input to be decoded is not correctly encoded.", Du, e);
	}
};
function Ru(e) {
	return typeof e == "string" ? Lu(e) : Iu(e);
}
var zu = class extends Error {
	code;
	constructor(e, t) {
		super(e, t), this.name = this.constructor.name, this.code = Od, Error.captureStackTrace?.(this, this.constructor);
	}
}, Bu = class extends Error {
	code;
	constructor(e, t) {
		super(e, t), this.name = this.constructor.name, t?.code && (this.code = t?.code), Error.captureStackTrace?.(this, this.constructor);
	}
};
function Z(e, t, n) {
	return new Bu(e, {
		code: t,
		cause: n
	});
}
function Vu(e) {
	return e.toLowerCase().replace(/^application\//, "");
}
function Hu(e) {
	return !(typeof e != "object" || !e || Array.isArray(e));
}
function Uu(e) {
	Eu(e, Headers) && (e = Object.fromEntries(e.entries()));
	let t = new Headers(e ?? {});
	if (Tu && !t.has("user-agent") && t.set("user-agent", Tu), t.has("authorization")) throw X("\"options.headers\" must not include the \"authorization\" header name", Du);
	return t;
}
function Wu(e, t) {
	if (t !== void 0) {
		if (typeof t == "function" && (t = t(e.href)), !(t instanceof AbortSignal)) throw X("\"options.signal\" must return or be an instance of AbortSignal", Y);
		return t;
	}
}
function Gu(e, t, n = !1) {
	return e.pathname = e.pathname === "/" ? t : `${t}${n ? e.pathname : e.pathname.replace(/\/$/, "")}`, e;
}
function Ku(e, t) {
	return e.pathname = `${e.pathname.replace(/\/$/, "")}/${t}`, e;
}
async function qu(e, t, n, r) {
	if (!(e instanceof URL)) throw X(`"${t}" must be an instance of URL`, Y);
	od(e, r?.[Ou] !== !0);
	let i = n(new URL(e.href)), a = Uu(r?.headers);
	return a.set("accept", "application/json"), (r?.[ju] || fetch)(i.href, {
		body: void 0,
		headers: Object.fromEntries(a.entries()),
		method: "GET",
		redirect: "manual",
		signal: Wu(i, r?.signal)
	});
}
async function Ju(e, t) {
	return qu(e, "issuerIdentifier", (e) => {
		switch (t?.algorithm) {
			case void 0:
			case "oidc":
				Ku(e, ".well-known/openid-configuration");
				break;
			case "oauth2":
				Gu(e, ".well-known/oauth-authorization-server");
				break;
			default: throw X("\"options.algorithm\" must be \"oidc\" (default), or \"oauth2\"", Du);
		}
		return e;
	}, t);
}
function Yu(e, t, n, r) {
	try {
		if (typeof e != "string") throw X(`${t} must be a string`, Y, r);
		if (e.length === 0) throw X(`${t} must not be empty`, Du, r);
	} catch (e) {
		throw n ? Z(e.message, n, r) : e;
	}
}
async function Xu(e, t) {
	let n = e;
	if (!(n instanceof URL) && n !== Kd) throw X("\"expectedIssuerIdentifier\" must be an instance of URL", Y);
	if (!Eu(t, Response)) throw X("\"response\" must be an instance of Response", Y);
	if (t.status !== 200) throw Z("\"response\" is not a conform Authorization Server Metadata response (unexpected HTTP status code)", jd, t);
	Bd(t);
	let r = await Gd(t);
	if (Yu(r.issuer, "\"response\" body \"issuer\" property", Q, { body: r }), n !== Kd && new URL(r.issuer).href !== n.href) throw Z("\"response\" body \"issuer\" property does not match the expected value", Id, {
		expected: n.href,
		body: r,
		attribute: "issuer"
	});
	return r;
}
function Zu(e) {
	$u(e, "application/json");
}
function Qu(e, ...t) {
	let n = "\"response\" content-type must be ";
	if (t.length > 2) {
		let e = t.pop();
		n += `${t.join(", ")}, or ${e}`;
	} else t.length === 2 ? n += `${t[0]} or ${t[1]}` : n += t[0];
	return Z(n, Ad, e);
}
function $u(e, t) {
	if (vd(e) !== t) throw Qu(e, t);
}
function ed(e) {
	let t = e?.[ku];
	return typeof t == "number" && Number.isFinite(t) ? t : 0;
}
function td(e) {
	let t = e?.[Au];
	return typeof t == "number" && Number.isFinite(t) && Math.sign(t) !== -1 ? t : 30;
}
function nd() {
	return Math.floor(Date.now() / 1e3);
}
function rd(e) {
	if (typeof e != "object" || !e) throw X("\"as\" must be an object", Y);
	Yu(e.issuer, "\"as.issuer\"");
}
function id(e) {
	if (typeof e != "object" || !e) throw X("\"client\" must be an object", Y);
	Yu(e.client_id, "\"client.client_id\"");
}
var ad = URL.parse ? (e, t) => URL.parse(e, t) : (e, t) => {
	try {
		return new URL(e, t);
	} catch {
		return null;
	}
};
function od(e, t) {
	if (t && e.protocol !== "https:") throw Z("only requests to HTTPS are allowed", Md, e);
	if (e.protocol !== "https:" && e.protocol !== "http:") throw Z("only HTTP and HTTPS requests are allowed", Nd, e);
}
function sd(e, t, n, r) {
	let i;
	if (typeof e != "string" || !(i = ad(e))) throw Z(`authorization server metadata does not contain a valid ${n ? `"as.mtls_endpoint_aliases.${t}"` : `"as.${t}"`}`, e === void 0 ? Ld : Rd, { attribute: n ? `mtls_endpoint_aliases.${t}` : t });
	return od(i, r), i;
}
function cd(e, t, n, r) {
	return n && e.mtls_endpoint_aliases && t in e.mtls_endpoint_aliases ? sd(e.mtls_endpoint_aliases[t], t, n, r) : sd(e[t], t, n, r);
}
var ld = class extends Error {
	cause;
	code;
	error;
	status;
	error_description;
	response;
	constructor(e, t) {
		super(e, t), this.name = this.constructor.name, this.code = Dd, this.cause = t.cause, this.error = t.cause.error, this.status = t.response.status, this.error_description = t.cause.error_description, Object.defineProperty(this, "response", {
			enumerable: !1,
			value: t.response
		}), Error.captureStackTrace?.(this, this.constructor);
	}
}, ud = class extends Error {
	cause;
	code;
	response;
	status;
	constructor(e, t) {
		super(e, t), this.name = this.constructor.name, this.code = Ed, this.cause = t.cause, this.status = t.response.status, this.response = t.response, Object.defineProperty(this, "response", { enumerable: !1 }), Error.captureStackTrace?.(this, this.constructor);
	}
}, dd = /* @__PURE__ */ RegExp("^[,\\s]*([a-zA-Z0-9!#$%&\\'\\*\\+\\-\\.\\^_`\\|~]+)"), fd = /* @__PURE__ */ RegExp("^[,\\s]*([a-zA-Z0-9!#$%&\\'\\*\\+\\-\\.\\^_`\\|~]+)\\s*=\\s*\"((?:[^\"\\\\]|\\\\[\\s\\S])*)\"[,\\s]*(.*)"), pd = /* @__PURE__ */ RegExp("^[,\\s]*([a-zA-Z0-9!#$%&\\'\\*\\+\\-\\.\\^_`\\|~]+)\\s*=\\s*([a-zA-Z0-9!#$%&\\'\\*\\+\\-\\.\\^_`\\|~]+)[,\\s]*(.*)"), md = /* @__PURE__ */ RegExp("^([a-zA-Z0-9\\-\\._\\~\\+\\/]+={0,2})(?:$|[,\\s])(.*)");
function hd(e) {
	if (!Eu(e, Response)) throw X("\"response\" must be an instance of Response", Y);
	let t = e.headers.get("www-authenticate");
	if (t === null) return;
	let n = [], r = t;
	for (; r;) {
		let e = r.match(dd), t = e?.["1"].toLowerCase();
		if (!t) {
			if (/^[, \t]+$/.test(r)) break;
			return;
		}
		let i = r.substring(e[0].length);
		if (i && !i.match(/^[\s,]/)) return;
		let a = i.match(/^\s+(.*)$/), o = !!a;
		r = a ? a[1] : void 0;
		let s = {}, c;
		if (o) for (; r;) {
			let t, n;
			if (e = r.match(fd)) [, t, n, r] = e, n.includes("\\") && (n = n.replace(/\\([\s\S])/g, "$1")), s[t.toLowerCase()] = n;
			else if (e = r.match(pd)) [, t, n, r] = e, s[t.toLowerCase()] = n;
			else {
				if (r.startsWith(",")) break;
				if (e = r.match(md)) {
					if (Object.keys(s).length) break;
					[, c, r] = e;
					break;
				}
				return;
			}
		}
		else r = i || void 0;
		let l = {
			scheme: t,
			parameters: s
		};
		c && (l.token68 = c), n.push(l);
	}
	if (n.length) return n;
}
async function gd(e) {
	if (e.status > 399 && e.status < 500) {
		Bd(e), Zu(e);
		try {
			let t = await e.clone().json();
			if (Hu(t) && typeof t.error == "string" && t.error.length) return t;
		} catch {}
	}
}
async function _d(e, t, n) {
	if (e.status !== t) {
		xd(e);
		let t;
		throw (t = await gd(e)) ? (await e.body?.cancel(), new ld("server responded with an error in the response body", {
			cause: t,
			response: e
		})) : Z(`"response" is not a conform ${n} response (unexpected HTTP status code)`, jd, e);
	}
}
function vd(e) {
	return e.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
}
async function yd(e, t, n, r, i, a, o) {
	return await n(e, t, i, a), a.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8"), (o?.[ju] || fetch)(r.href, {
		body: i,
		headers: Object.fromEntries(a.entries()),
		method: "POST",
		redirect: "manual",
		signal: Wu(r, o?.signal)
	});
}
var bd = /* @__PURE__ */ new WeakMap();
function xd(e) {
	let t;
	if (t = hd(e)) throw new ud("server responded with a challenge in the WWW-Authenticate HTTP Header", {
		cause: t,
		response: e
	});
}
function Sd(e, t) {
	if (Array.isArray(t.claims.aud)) {
		if (!t.claims.aud.includes(e)) throw Z("unexpected JWT \"aud\" (audience) claim value", Fd, {
			expected: e,
			claims: t.claims,
			claim: "aud"
		});
	} else if (t.claims.aud !== e) throw Z("unexpected JWT \"aud\" (audience) claim value", Fd, {
		expected: e,
		claims: t.claims,
		claim: "aud"
	});
	return t;
}
function Cd(e, t) {
	let n = e[qd]?.(t) ?? e.issuer;
	if (t.claims.iss !== n) throw Z("unexpected JWT \"iss\" (issuer) claim value", Fd, {
		expected: n,
		claims: t.claims,
		claim: "iss"
	});
	return t;
}
var wd = {
	aud: "audience",
	c_hash: "code hash",
	client_id: "client id",
	exp: "expiration time",
	iat: "issued at",
	iss: "issuer",
	jti: "jwt id",
	nonce: "nonce",
	s_hash: "state hash",
	sub: "subject",
	ath: "access token hash",
	htm: "http method",
	htu: "http uri",
	cnf: "confirmation",
	auth_time: "authentication time"
};
function Td(e, t) {
	for (let n of e) if (t.claims[n] === void 0) throw Z(`JWT "${n}" (${wd[n]}) claim missing`, Q, { claims: t.claims });
	return t;
}
var Ed = "OAUTH_WWW_AUTHENTICATE_CHALLENGE", Dd = "OAUTH_RESPONSE_BODY_ERROR", Od = "OAUTH_UNSUPPORTED_OPERATION", kd = "OAUTH_PARSE_ERROR", Q = "OAUTH_INVALID_RESPONSE", Ad = "OAUTH_RESPONSE_IS_NOT_JSON", jd = "OAUTH_RESPONSE_IS_NOT_CONFORM", Md = "OAUTH_HTTP_REQUEST_FORBIDDEN", Nd = "OAUTH_REQUEST_PROTOCOL_FORBIDDEN", Pd = "OAUTH_JWT_TIMESTAMP_CHECK_FAILED", Fd = "OAUTH_JWT_CLAIM_COMPARISON_FAILED", Id = "OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED", Ld = "OAUTH_MISSING_SERVER_METADATA", Rd = "OAUTH_INVALID_SERVER_METADATA";
function zd(e, t) {
	if (typeof t.header.typ != "string" || Vu(t.header.typ) !== e) throw Z("unexpected JWT \"typ\" header parameter value", Q, { header: t.header });
	return t;
}
function Bd(e) {
	if (e.bodyUsed) throw X("\"response\" body has been used already", Du);
}
async function Vd(e, t, n, r, i) {
	rd(e), id(t), Yu(r, "\"token\"");
	let a = cd(e, "introspection_endpoint", t.use_mtls_endpoint_aliases, i?.[Ou] !== !0), o = new URLSearchParams(i?.additionalParameters);
	o.set("token", r);
	let s = Uu(i?.headers);
	return i?.requestJwtResponse ?? t.introspection_signed_response_alg ? s.set("accept", "application/token-introspection+jwt") : s.set("accept", "application/json"), yd(e, t, n, a, o, s, i);
}
async function Hd(e, t, n, r) {
	if (rd(e), id(t), !Eu(n, Response)) throw X("\"response\" must be an instance of Response", Y);
	await _d(n, 200, "Introspection Endpoint");
	let i;
	if (vd(n) === "application/token-introspection+jwt") {
		Bd(n);
		let { claims: a, jwt: o } = await Ud(await n.text(), Wd.bind(void 0, t.introspection_signed_response_alg, e.introspection_signing_alg_values_supported, "RS256"), ed(t), td(t), r?.[Mu]).then(zd.bind(void 0, "token-introspection+jwt")).then(Td.bind(void 0, [
			"aud",
			"iat",
			"iss"
		])).then(Cd.bind(void 0, e)).then(Sd.bind(void 0, t.client_id));
		if (bd.set(n, o), !Hu(a.token_introspection)) throw Z("JWT \"token_introspection\" claim must be a JSON object", Q, { claims: a });
		i = a.token_introspection;
	} else Bd(n), i = await Gd(n);
	if (typeof i.active != "boolean") throw Z("\"response\" body \"active\" property must be a boolean", Q, { body: i });
	return i;
}
async function Ud(e, t, n, r, i) {
	let { 0: a, 1: o, length: s } = e.split(".");
	if (s === 5) {
		if (i !== void 0) e = await i(e), {0: a, 1: o, length: s} = e.split(".");
		else throw new zu("JWE decryption is not configured", { cause: e });
	}
	if (s !== 3) throw Z("Invalid JWT", Q, e);
	let c;
	try {
		c = JSON.parse(Fu(Ru(a)));
	} catch (e) {
		throw Z("failed to parse JWT Header body as base64url encoded JSON", kd, e);
	}
	if (!Hu(c)) throw Z("JWT Header must be a top level object", Q, e);
	if (t(c), c.crit !== void 0) throw new zu("no JWT \"crit\" header parameter extensions are supported", { cause: { header: c } });
	let l;
	try {
		l = JSON.parse(Fu(Ru(o)));
	} catch (e) {
		throw Z("failed to parse JWT Payload body as base64url encoded JSON", kd, e);
	}
	if (!Hu(l)) throw Z("JWT Payload must be a top level object", Q, e);
	let u = nd() + n;
	if (l.exp !== void 0) {
		if (typeof l.exp != "number") throw Z("unexpected JWT \"exp\" (expiration time) claim type", Q, { claims: l });
		if (l.exp <= u - r) throw Z("unexpected JWT \"exp\" (expiration time) claim value, expiration is past current timestamp", Pd, {
			claims: l,
			now: u,
			tolerance: r,
			claim: "exp"
		});
	}
	if (l.iat !== void 0 && typeof l.iat != "number") throw Z("unexpected JWT \"iat\" (issued at) claim type", Q, { claims: l });
	if (l.iss !== void 0 && typeof l.iss != "string") throw Z("unexpected JWT \"iss\" (issuer) claim type", Q, { claims: l });
	if (l.nbf !== void 0) {
		if (typeof l.nbf != "number") throw Z("unexpected JWT \"nbf\" (not before) claim type", Q, { claims: l });
		if (l.nbf > u + r) throw Z("unexpected JWT \"nbf\" (not before) claim value", Pd, {
			claims: l,
			now: u,
			tolerance: r,
			claim: "nbf"
		});
	}
	if (l.aud !== void 0 && typeof l.aud != "string" && !Array.isArray(l.aud)) throw Z("unexpected JWT \"aud\" (audience) claim type", Q, { claims: l });
	return {
		header: c,
		claims: l,
		jwt: e
	};
}
function Wd(e, t, n, r) {
	if (e !== void 0) {
		if (typeof e == "string" ? r.alg !== e : !e.includes(r.alg)) throw Z("unexpected JWT \"alg\" header parameter", Q, {
			header: r,
			expected: e,
			reason: "client configuration"
		});
	} else if (Array.isArray(t)) {
		if (!t.includes(r.alg)) throw Z("unexpected JWT \"alg\" header parameter", Q, {
			header: r,
			expected: t,
			reason: "authorization server metadata"
		});
	} else if (n !== void 0) {
		if (typeof n == "string" ? r.alg !== n : typeof n == "function" ? !n(r.alg) : !n.includes(r.alg)) throw Z("unexpected JWT \"alg\" header parameter", Q, {
			header: r,
			expected: n,
			reason: "default value"
		});
	} else throw Z("missing client or server configuration to verify used JWT \"alg\" header parameter", void 0, {
		client: e,
		issuer: t,
		fallback: n
	});
}
async function Gd(e, t = Zu) {
	let n;
	try {
		n = await e.json();
	} catch (n) {
		throw t(e), Z("failed to parse \"response\" body as JSON", kd, n);
	}
	if (!Hu(n)) throw Z("\"response\" body must be a top level object", Q, { body: n });
	return n;
}
var Kd = Symbol(), qd = Symbol(), Jd = 30, Yd = 3e4, Xd = 6e5, Zd = 5e3, Qd = 3e4, $d = 5e3, ef = 1e4, tf = class extends Error {
	reason;
	constructor(e) {
		super(`invalid credential: ${e}`), this.name = "PassportUnauthorized", this.reason = e;
	}
}, nf = new TextEncoder(), rf = (e) => {
	try {
		return wu(e).iss ?? null;
	} catch {
		return null;
	}
}, af = (e) => Uint8Array.from({ length: e.length / 2 }, (t, n) => parseInt(e.slice(n * 2, n * 2 + 2), 16)), of = (e) => typeof e == "string" ? e.split(" ").filter((e) => e !== "") : null, sf = (e, t) => {
	if (e === null) return null;
	for (let n of e.split(";")) {
		let e = n.indexOf("=");
		if (e !== -1 && n.slice(0, e).trim() === t) return n.slice(e + 1).trim();
	}
	return null;
}, cf = (e, t) => {
	if ("bearer" in t) {
		let t = e.headers.get("authorization");
		if (t === null) return null;
		let n = t.indexOf(" ");
		if (n === -1 || t.slice(0, n).toLowerCase() !== "bearer") return null;
		let r = t.slice(n + 1);
		return r === "" ? null : r;
	}
	if ("header" in t) {
		let n = e.headers.get(t.header);
		return n === null || n === "" ? null : n;
	}
	let n = sf(e.headers.get("cookie"), t.cookie);
	return n === null || n === "" ? null : n;
}, lf = (e, t) => ({
	provider: e,
	sub: t.sub,
	scopes: [...t.scopes],
	claims: structuredClone(t.claims)
}), uf = /* @__PURE__ */ new Set(), df = (e) => async (t, n) => {
	let r = new Request(t, n);
	uf.add(r);
	try {
		return await e.fetchImpl(r);
	} finally {
		uf.delete(r);
	}
}, ff = () => AbortSignal.timeout(Zd), $ = (e) => {
	throw Error(`passport: ${e}`);
}, pf = (e) => {
	throw new tf(e);
}, mf = (e, t) => !Array.isArray(e) || e.length === 0 || !e.every((e) => typeof e == "string" && e !== "") ? $(`${t} must be a non-empty array of scope strings`) : [...e], hf = (e, t) => {
	if (e === void 0) return { bearer: !0 };
	if (typeof e != "object" || !e) return $(`${t}: credential must be an object`);
	let [n, ...r] = Object.entries(e);
	if (n === void 0 || r.length > 0) return $(`${t}: credential must set exactly one of bearer, cookie, header`);
	let [i, a] = n;
	return i === "bearer" && a === !0 ? { bearer: !0 } : i === "cookie" && typeof a == "string" && a !== "" ? { cookie: a } : i === "header" && typeof a == "string" && a !== "" ? { header: a.toLowerCase() } : $(`${t}: credential must be {bearer: true}, {cookie: name}, or {header: name}`);
}, gf = (e, t) => {
	let n = globalThis.process?.env, r = t?.env ?? n ?? {}, i = (e, t) => {
		if (e === void 0 || typeof e == "string") return e;
		let n = typeof e == "object" && e && Object.keys(e).length === 1 ? e.env : void 0;
		if (typeof n == "string" && n !== "") {
			let e = r[n];
			return (e === void 0 || e === "") && $(`env var ${n} (for ${t}) is not set`), e;
		}
		return $(`${t} must be a string or {env: "NAME"}`);
	}, a = {
		fetchImpl: t?.fetch ?? ((e) => fetch(e)),
		now: t?.now ?? (() => Date.now())
	};
	typeof e == "object" && e || $("config must be an object");
	let o = e.providers;
	Array.isArray(o) || $("providers must be an array");
	let s = /* @__PURE__ */ new Set(), c = /* @__PURE__ */ new Set(), l = o.map((e) => {
		if (typeof e != "object" || !e) return $("provider entries must be objects");
		let t = { ...e };
		"secret" in t && (t.secret = i(t.secret, "secret")), "key" in t && (t.key = i(t.key, "key"));
		let n = t.keys;
		Array.isArray(n) && (t.keys = n.map((e, t) => {
			if (typeof e != "object" || !e || !("token" in e)) return e;
			let n = { ...e }, r = n.token;
			return n.token = Array.isArray(r) ? r.map((e) => i(e, `keys[${t}].token`)) : i(r, `keys[${t}].token`), n;
		}));
		let r = t.auth;
		typeof r == "object" && r && "bearer" in r && (t.auth = {
			...r,
			bearer: i(r.bearer, "auth.bearer")
		});
		let o = t.id;
		if (typeof o != "string" || o === "") return $("provider id must be a non-empty string");
		if (s.has(o)) return $(`duplicate provider id ${JSON.stringify(o)}`);
		s.add(o);
		let l = `provider ${JSON.stringify(o)}`, u = hf(t.credential, l);
		switch (t.type) {
			case "jwt": return _f(t, o, l, u, a);
			case "staticToken": return xf(t, o, l, u, c);
			case "introspect": return Sf(t, o, l, u, a);
			default: return $(`${l}: type must be "jwt", "staticToken", or "introspect"`);
		}
	}), u = [...l.filter((e) => e.kind === "staticToken"), ...l.filter((e) => e.kind !== "staticToken")];
	return { validate: async (e) => {
		for (let t of u) {
			let n = cf(e, t.credential);
			if (n === null || t.kind === "jwt" && rf(n) !== t.issuer) continue;
			let r = await t.verify(n);
			if (r !== "pass") return lf(t.id, r);
		}
		return null;
	} };
}, _f = (e, t, n, r, i) => {
	let a = e.issuer;
	if (typeof a != "string" || a === "") return $(`${n}: issuer must be a non-empty string`);
	let o = [
		"jwksUrl",
		"key",
		"secret"
	].filter((t) => e[t] !== void 0);
	if (o.length > 1) return $(`${n}: at most one of jwksUrl, key, secret`);
	for (let t of o) if (typeof e[t] != "string" || e[t] === "") return $(`${n}: ${t} must be a non-empty string`);
	let s = e.alg;
	if (e.key !== void 0) {
		if (s !== "RS256" && s !== "ES256" && s !== "EdDSA") return $(`${n}: key requires alg "RS256", "ES256", or "EdDSA"`);
	} else if (s !== void 0) return $(`${n}: alg is only valid with key`);
	let c = bf(e.audience, `${n}: audience`), l = e.scopes === void 0 ? [] : mf(e.scopes, `${n}: scopes`), u = e.key, d = e.secret, f = (e) => ({
		algorithms: e,
		issuer: a,
		audience: c,
		clockTolerance: Jd,
		currentDate: new Date(i.now())
	}), p;
	if (d !== void 0) {
		let e = nf.encode(d);
		p = async (t) => (await Xl(t, e, f(["HS256"]))).payload;
	} else if (u !== void 0) {
		let e = null, t = () => e ??= Cu(u, s);
		p = async (n) => {
			let r;
			try {
				r = await t();
			} catch {
				return e = null, pf("configured key failed to import");
			}
			return (await Xl(n, r, f([s]))).payload;
		};
	} else {
		let t = e.jwksUrl, r = t === void 0 ? vf(a, n) : null, o = t === void 0 ? null : vf(t, `${n}: jwksUrl`), s = null, c = () => o === null ? s ??= (async () => {
			let e = await Ju(r, {
				algorithm: "oidc",
				[ju]: df(i),
				signal: ff
			});
			return vf((await Xu(r, e)).jwks_uri, `${n}: discovered jwks_uri`);
		})().catch((e) => {
			throw s = null, e;
		}) : Promise.resolve(o), l = null, u = async () => ({
			createdAt: i.now(),
			keySet: Su(await c(), {
				cacheMaxAge: Xd,
				cooldownDuration: Yd,
				timeoutDuration: Zd,
				[_u]: df(i)
			})
		}), d = () => {
			let e = u();
			return l = e, e.catch(() => {
				l === e && (l = null);
			}), e;
		}, m = async () => {
			let e = l ?? d(), t = await e;
			return i.now() - t.createdAt < Xd ? t : l === e ? d() : m();
		}, h = async (e, t) => (await Xl(e, t.keySet, f([
			"RS256",
			"ES256",
			"EdDSA"
		]))).payload;
		p = async (e) => h(e, await m());
	}
	return {
		id: t,
		kind: "jwt",
		credential: r,
		issuer: a,
		verify: async (e) => {
			let t;
			try {
				t = await p(e);
			} catch (e) {
				if (e instanceof tf) throw e;
				return pf(yf(e, u !== void 0));
			}
			let { exp: n, iat: r } = t;
			if (typeof n != "number" || !Number.isInteger(n) || typeof r != "number" || !Number.isInteger(r)) return pf("exp and iat must be integers");
			if (Math.floor(i.now() / 1e3) < r - Jd) return pf("token not yet valid");
			let a = t.sub;
			if (typeof a != "string" || a === "") return pf("sub must be a non-empty string");
			let o = t.scope;
			return o !== void 0 && typeof o != "string" ? pf("scope must be a space-separated string") : {
				sub: a,
				scopes: of(o) ?? [...l],
				claims: structuredClone(t)
			};
		}
	};
}, vf = (e, t) => {
	if (typeof e != "string" || e === "") return $(`${t} must be a non-empty HTTPS URL`);
	let n;
	try {
		n = new URL(e);
	} catch {
		return $(`${t} must be a non-empty HTTPS URL`);
	}
	return n.protocol !== "https:" || n.username !== "" || n.password !== "" ? $(`${t} must be a non-empty HTTPS URL`) : n;
}, yf = (e, t) => {
	if (e instanceof kc) return "token expired";
	if (e instanceof Oc) switch (e.claim) {
		case "nbf":
		case "iat": return "token not yet valid";
		case "iss": return "issuer mismatch";
		case "aud": return "audience mismatch";
		case "exp": return "exp and iat must be integers";
		case "sub": return "sub must be a non-empty string";
	}
	return e instanceof Ac ? "algorithm mismatch" : e instanceof Ic ? "signature verification failed" : e instanceof Nc ? "unknown signing key" : e instanceof Fc || !(e instanceof K) ? t ? "configured key failed to import" : "signing keys unavailable" : "malformed token";
}, bf = (e, t) => !Array.isArray(e) || e.length === 0 || !e.every((e) => typeof e == "string" && e !== "") ? $(`${t} must be a non-empty array of strings`) : [...e], xf = (e, t, n, r, i) => {
	let a = e.keys;
	if (!Array.isArray(a) || a.length === 0) return $(`${n}: keys must be a non-empty array`);
	let o = /* @__PURE__ */ new Set(), s = a.map((e) => {
		if (typeof e != "object" || !e) return $(`${n}: key entries must be objects`);
		let t = e, r = t.name;
		if (typeof r != "string" || r === "") return $(`${n}: key name must be a non-empty string`);
		if (o.has(r)) return $(`${n}: duplicate key name ${JSON.stringify(r)}`);
		o.add(r);
		let a = t.token, s = t.hash;
		if (a === void 0 == (s === void 0)) return $(`${n}: key ${JSON.stringify(r)} must set exactly one of token or hash`);
		let c = Array.isArray(a) ? a : [a], l = Array.isArray(s) ? s : [s];
		if (a !== void 0 && (c.length === 0 || !c.every((e) => typeof e == "string" && e !== ""))) return $(`${n}: key ${JSON.stringify(r)} token must be a non-empty string or array of non-empty strings`);
		if (s !== void 0 && (l.length === 0 || !l.every((e) => typeof e == "string" && /^sha256:[0-9a-f]{64}$/.test(e)))) return $(`${n}: key ${JSON.stringify(r)} hash must be "sha256:<64 hex>" or an array of them`);
		let u = a === void 0 ? l.map((e) => e.slice(7)) : c.map(vc);
		for (let e of u) {
			if (i.has(e)) return $(`${n}: duplicate static token credential`);
			i.add(e);
		}
		let d = t.claims;
		return d !== void 0 && (typeof d != "object" || !d || Array.isArray(d)) ? $(`${n}: key ${JSON.stringify(r)} claims must be an object`) : {
			name: r,
			hashes: u.map(af),
			scopes: t.scopes === void 0 ? [] : mf(t.scopes, `${n}: key ${JSON.stringify(r)} scopes`),
			claims: structuredClone(d ?? {})
		};
	});
	return {
		id: t,
		kind: "staticToken",
		credential: r,
		verify: (e) => {
			let t = yc(e), n = null;
			for (let e of s) for (let r of e.hashes) bc(t, r) && (n ??= e);
			return Promise.resolve(n === null ? "pass" : {
				sub: n.name,
				scopes: n.scopes,
				claims: n.claims
			});
		}
	};
}, Sf = (e, t, n, r, i) => {
	let a = vf(e.url, `${n}: url`), o = e.cacheTtlMs ?? Qd;
	if (typeof o != "number" || !Number.isFinite(o) || o <= 0) return $(`${n}: cacheTtlMs must be a positive number`);
	let s = e.auth;
	if (s !== void 0) {
		let e = typeof s == "object" && s ? s.bearer : void 0;
		if (typeof e != "string" || e === "" || Object.keys(s).length !== 1) return $(`${n}: auth must be {bearer: token}`);
	}
	let c = s === void 0 ? null : `Bearer ${s.bearer}`, l = e.issuer;
	l !== void 0 && vf(l, `${n}: issuer`);
	let u = l === void 0 ? a.origin : l, d = e.audience === void 0 ? null : bf(e.audience, `${n}: audience`), f = {
		issuer: u,
		introspection_endpoint: a.href
	}, p = { client_id: t }, m = (e, t, n, r) => {
		c !== null && r.set("authorization", c);
	}, h = /* @__PURE__ */ new Map(), g = /* @__PURE__ */ new Map(), _ = (e, t, n, r = 1e400) => {
		let a = i.now(), o = Math.min(a + t, r);
		o <= a || (h.size >= ef && h.clear(), h.set(e, {
			until: o,
			cached: n
		}));
	}, v = (e) => "account" in e ? e.account : pf(e.reason);
	return {
		id: t,
		kind: "introspect",
		credential: r,
		verify: async (n) => {
			let r = vc(`${t}:${n}`), a = h.get(r);
			if (a !== void 0 && i.now() < a.until) return v(a.cached);
			let s = g.get(r);
			if (s !== void 0) return v(await s);
			let c = (async () => {
				let t;
				try {
					t = await Vd(f, p, m, n, {
						[ju]: df(i),
						signal: ff
					});
				} catch {
					return { reason: "introspection endpoint unreachable" };
				}
				if (!t.ok) return { reason: `introspection returned ${t.status}` };
				let a;
				try {
					a = await Hd(f, p, t);
				} catch {
					return { reason: "introspection returned an invalid response" };
				}
				if (!a.active) {
					let e = { reason: "credential inactive" };
					return _(r, $d, e), e;
				}
				if (e.issuer !== void 0 && a.iss !== u) return { reason: "issuer mismatch" };
				let s = Array.isArray(a.aud) ? a.aud : [a.aud];
				if (d !== null && !d.some((e) => s.includes(e))) return { reason: "audience mismatch" };
				let c = a.sub;
				if (typeof c != "string" || c === "") return { reason: "introspection response missing sub" };
				let { active: l, ...h } = a, g = { account: {
					sub: c,
					scopes: of(a.scope) ?? [],
					claims: h
				} };
				return _(r, o, g, a.exp === void 0 ? 1e400 : a.exp * 1e3), g;
			})();
			g.set(r, c);
			try {
				return v(await c);
			} finally {
				g.delete(r);
			}
		}
	};
}, Cf = "/.well-known/oauth-protected-resource", wf = (e) => `${encodeURIComponent(e.provider)}:${e.sub}`, Tf = (e, t, n) => Response.json({
	error: t.error ?? "unauthorized",
	error_description: n
}, {
	status: e,
	headers: { "WWW-Authenticate": `Bearer ${Object.entries(t).filter(([, e]) => e !== void 0 && e !== "").map(([e, t]) => `${e}="${t}"`).join(", ")}` }
}), Ef = (e) => {
	let t = e.aud;
	return typeof t == "string" ? [t] : Array.isArray(t) ? t.filter((e) => typeof e == "string") : [];
}, Df = (e) => {
	let t = "providers" in e, n = t ? gf(e) : e, r = t ? e.providers.filter((e) => e.type === "jwt") : [], i = new Set(r.map(({ id: e }) => e)), a = r.flatMap(({ audience: e }) => e), o = async (e) => {
		try {
			return { principal: await n.validate(e) };
		} catch (e) {
			if (e instanceof tf || e instanceof Error && e.name === "PassportUnauthorized" && typeof e.reason == "string") return { refused: e.reason };
			throw e;
		}
	}, s = (e, t) => {
		if (r.length === 0) return null;
		let n = (e.headers.get("host") ?? new URL(e.url).host).toLowerCase();
		for (let e of a) {
			if (!URL.canParse(e)) continue;
			let r = new URL(e);
			if (r.host === n && r.pathname === t) return e;
		}
		let i = `https://${n}${t}`;
		throw Error(`statewire: no jwt provider's audience holds this endpoint's resource; add ${i} (or its http:// form) to one`);
	}, c = (e, t, n) => {
		let i = r.find(({ id: t }) => t === e.provider);
		if (i === void 0) return !0;
		let a = Ef(e.claims).filter((e) => i.audience.includes(e) && URL.canParse(e)).map((e) => new URL(e));
		return a.length === 0 || a.some(({ host: e, pathname: r }) => {
			if (t !== void 0 && e !== t.toLowerCase()) return !1;
			let i = r.endsWith("/") ? r : `${r}/`, a = n.endsWith("/") ? n : `${n}/`;
			return r === n || n.startsWith(i) || r.startsWith(a);
		});
	}, l = (e) => {
		let t = new URL(e);
		return `${t.origin}${Cf}${t.pathname}`;
	};
	return {
		authorize: async ({ httpHeaders: e, clientHeaders: t }, n) => {
			let { principal: r, refused: i } = await o(new Request("http://statewire.invalid/", { headers: {
				...e,
				...t
			} }));
			if (i !== void 0 || r == null) throw Response.json({ detail: i ?? "a credential is required" }, { status: 401 });
			if (!c(r, e.host, n)) throw Response.json({ detail: `the token is not for ${n}` }, { status: 401 });
			let a = r.claims.exp;
			return Ki(wf(r), {
				expiresAt: typeof a == "number" ? a * 1e3 : null,
				claims: r
			});
		},
		admit: async (e, t, n, r, a) => {
			let u = a ? s(e, t) : null, d = {
				...u !== null && { resource_metadata: l(u) },
				scope: r.join(" ")
			}, { principal: f, refused: p } = await o(e);
			if (p !== void 0) return Tf(401, {
				error: "invalid_token",
				...d
			}, p);
			if (f == null) return e.headers.has("authorization") ? Tf(401, {
				error: "invalid_token",
				...d
			}, "no provider accepts this credential") : Tf(401, d, "a bearer token is required");
			if (u !== null && i.has(f.provider) && !Ef(f.claims).includes(u)) return Tf(401, {
				error: "invalid_token",
				...d
			}, `the token is not for ${u}`);
			let m = e.headers.get("host") ?? new URL(e.url).host;
			if (u === null && !c(f, m, n)) return Tf(401, {
				error: "invalid_token",
				...d
			}, `the token is not for ${n}`);
			let h = r.filter((e) => !f.scopes.includes(e));
			return h.length > 0 ? Tf(403, {
				error: "insufficient_scope",
				...d
			}, `requires scope ${h.join(" ")}`) : {
				auth: wf(f),
				claims: f
			};
		},
		metadata: (e, t, n) => {
			let i = s(e, t);
			return i === null ? null : Response.json({
				resource: i,
				authorization_servers: [...new Set(r.filter(({ audience: e }) => e.includes(i)).map(({ issuer: e }) => e))],
				scopes_supported: n,
				bearer_methods_supported: ["header"]
			});
		}
	};
}, Of = (e) => e.startsWith(`${Cf}/`) ? e.slice(37) : null, kf = /^(\/[A-Za-z0-9._~-]+)+$/, Af = /^[A-Za-z0-9._~-]{1,256}$/, jf = /* @__PURE__ */ new Set([
	"/ws",
	"/stream",
	"/frames"
]), Mf = "/mcp", Nf = 1024, Pf = /^:[A-Za-z_][A-Za-z0-9_]*$/, Ff = /* @__PURE__ */ new WeakMap(), If = (e) => e === void 0 ? "*" : e.toUpperCase(), Lf = (e, t) => {
	let n = /* @__PURE__ */ new Set();
	return e.slice(1).split("/").map((r) => {
		if (!r.startsWith(":")) return r;
		if (!Pf.test(r)) throw TypeError(`statewire: ${t} path ${e} has a param that isn't :name (a letter or _, then letters, digits or _)`);
		let i = r.slice(1);
		if (n.has(i)) throw TypeError(`statewire: ${t} path ${e} names :${i} twice`);
		return n.add(i), { param: i };
	});
}, Rf = (e) => {
	let t = Ff.get(e);
	if (t !== void 0) return t;
	let n = /* @__PURE__ */ new Map(), r = 0, i = (e, t, { handler: i, scopes: a = [] }, o) => {
		if (!e.startsWith("/")) throw TypeError(`statewire: ${o} path must start with "/"`);
		if (jf.has(e)) throw TypeError(`statewire: ${o} path ${e} is reserved`);
		if (typeof i != "function") throw TypeError(`statewire: ${o} handler must be a function`);
		let s = o === "mcp" ? e.slice(1).split("/") : Lf(e, o), c = JSON.stringify(s.map((e) => typeof e == "string" ? e : 0)), l = n.get(c);
		if (l === void 0 && n.set(c, l = {
			segments: s,
			methods: /* @__PURE__ */ new Map()
		}), l.methods.has(t)) throw TypeError(`statewire: two routes answer ${t === "*" ? "every method" : t} ${e}`);
		l.methods.set(t, {
			handle: i,
			scopes: a,
			mcp: o === "mcp",
			segments: s,
			order: r++
		});
	};
	e.mcp !== void 0 && i(e.mcp.path ?? Mf, "*", e.mcp, "mcp");
	for (let t of e.routes ?? []) i(t.path ?? "/", If(t.method), t, "route");
	let a = [...n.values()], o = [...a.filter((e) => e.segments.every(Bf)), ...a.filter((e) => !e.segments.every(Bf))];
	return Ff.set(e, o), o;
}, zf = (e) => e.state !== void 0 || e.commands !== void 0, Bf = (e) => typeof e == "string", Vf = (e, t) => {
	let n = t.slice(1).split("/"), r = [];
	for (let t of e) {
		if (t.segments.length !== n.length) continue;
		let e = [];
		t.segments.every((t, r) => {
			let i = n[r];
			if (typeof t == "string") return t === i;
			if (i === "") return !1;
			try {
				return e[r] = decodeURIComponent(i), !0;
			} catch {
				return !1;
			}
		}) && r.push({
			route: t,
			values: e
		});
	}
	return r;
}, Hf = (e, t) => Object.fromEntries(e.segments.flatMap((e, n) => typeof e == "string" ? [] : [[e.param, t[n]]])), Uf = (e) => e.headers.get("upgrade")?.toLowerCase() === "websocket", Wf = (e, t, n) => {
	if (jf.has(n)) return zf(e) ? "statewire" : W();
	let r = Vf(Rf(e), n);
	if (r.length === 0) return W();
	let i = t.method.toUpperCase(), a;
	for (let { route: e, values: t } of r) {
		let n = e.methods.get(i) ?? e.methods.get("*");
		if (n !== void 0) {
			if (e.segments.every(Bf)) {
				a = {
					entry: n,
					values: t
				};
				break;
			}
			(a === void 0 || n.order < a.entry.order) && (a = {
				entry: n,
				values: t
			});
		}
	}
	if (a !== void 0) return {
		entry: a.entry,
		params: Hf(a.entry, a.values)
	};
	let o = new Set(r.flatMap(({ route: e }) => [...e.methods.keys()]));
	return new Response(null, {
		status: 405,
		headers: { Allow: [...o].join(", ") }
	});
}, Gf = Sn(({ host: e, id: t, cell: n }) => {
	let r = wn(e({ id: t })), [i] = ui(() => ({})), a = Oi({});
	return Rf(r), n.surface = r, zf(r) ? r : {
		...r,
		state: i,
		commands: a
	};
}), Kf = 1e4, qf = (e, t) => {
	e.active += 1;
	let n = !0, r = () => n ? (n = !1, clearTimeout(i), --e.active, !0) : !1, i = setTimeout(r, Kf);
	return i.unref?.(), {
		...t,
		attach: (e) => {
			if (!n) e.close(1013, "statewire: the upgrade waited too long; reconnect");
			else try {
				t.attach(e);
			} finally {
				r();
			}
		}
	};
}, Jf = (e, t) => {
	if (e.body === null) return t(), e;
	let n = !1, r = !1, i = () => {
		n || (n = !0, t());
	}, a = e.body.getReader(), o = new ReadableStream({
		pull: async (e) => {
			try {
				let t = await a.read();
				if (r) return;
				t.done ? (i(), e.close()) : e.enqueue(t.value);
			} catch (t) {
				if (r) return;
				i(), e.error(t);
			}
		},
		cancel: (e) => (r = !0, a.cancel(e).finally(i))
	});
	return new Response(o, {
		status: e.status,
		statusText: e.statusText,
		headers: e.headers
	});
}, Yf = (e) => {
	let { hosts: t, auth: n, maxInstances: r = Nf, clients: i, accept: a, ...o } = e;
	if (!Number.isInteger(r) || r < 1) throw TypeError("statewire: maxInstances must be a positive integer");
	if (n !== void 0 && o.authorize !== void 0) throw TypeError("statewire: auth and authorize both decide the caller; pass one");
	let s = n === void 0 ? null : Df(n), c = Object.keys(t).sort((e, t) => t.length - e.length);
	for (let e of c) {
		if (!kf.test(e)) throw TypeError(`statewire: host path ${JSON.stringify(e)} must look like "/games": segments of [A-Za-z0-9._~-], no trailing slash`);
		if (typeof t[e] != "function") throw TypeError(`statewire: host ${e} must be a resource`);
		let n = c.find((t) => t !== e && e.startsWith(`${t}/`));
		if (n !== void 0) throw TypeError(`statewire: host path ${e} is inside ${n}/{id}`);
	}
	let l = ea(o.allowedOrigins), u = aa(o.clientHeaderNames), d = /* @__PURE__ */ new Map(), f = /* @__PURE__ */ new Map(), p = !1, m = (e, n) => {
		let r = `${e}/${n}`, a = d.get(r);
		if (a === void 0) {
			let c = { surface: null };
			a = {
				id: n,
				path: r,
				cell: c,
				active: 0,
				host: rc({
					...o,
					allowedOrigins: "*",
					...s !== null && { authorize: (e) => s.authorize(e, r) },
					...i !== void 0 && { clients: i({
						prefix: e,
						id: n
					}) },
					transport: Gf({
						host: t[e],
						id: n,
						cell: c
					})
				})
			}, d.set(r, a);
		}
		return a;
	}, h = async (e, t, n) => {
		if (s !== null) return s.admit(t, new URL(t.url).pathname, e.path, n.scopes, n.mcp);
		try {
			return await qi(o.authorize, sa(u, Object.fromEntries(t.headers)));
		} catch (e) {
			if (e instanceof Response) return e;
			throw e;
		}
	}, g = async (e, t, n, r) => {
		let i = await h(e, t, n);
		if (i instanceof Response) return i;
		let a = e.cell.surface;
		return n.handle(t, {
			id: e.id,
			params: r,
			caller: i.auth,
			claims: i.claims,
			state: a.state,
			commands: a.commands === void 0 ? void 0 : oc(a.commands, i)
		});
	}, _ = async (e, t, n) => {
		let r = Wf(e.cell.surface, t, n);
		if (r instanceof Response) return r;
		if (r !== "statewire") return g(e, t, r.entry, r.params);
		if (n === "/ws" && Uf(t)) {
			let n = await e.host.upgrade(t);
			return n instanceof Response ? n : uc(qf(e, n));
		}
		return e.host.fetch(t);
	}, v = (e) => {
		for (let t of c) {
			if (!e.startsWith(`${t}/`)) continue;
			let n = e.slice(t.length + 1), r = n.indexOf("/"), i = r === -1 ? n : n.slice(0, r);
			if (!Af.test(i) || i === "." || i === "..") return null;
			let a = r === -1 ? "/" : n.slice(r);
			return {
				prefix: t,
				id: i,
				key: `${t}/${i}`,
				rest: a
			};
		}
		return null;
	}, y = () => {
		for (let e of d.values()) {
			if (e.active > 0 || !ac(e.host)) continue;
			d.delete(e.path);
			let t = e.host.close().catch((e) => console.error("statewire: closing an idle instance failed", e)).finally(() => f.delete(e.path));
			return f.set(e.path, t), !0;
		}
		return !1;
	}, b = async (e, t) => {
		if (a !== void 0 && !d.has(e.key)) {
			let t = await a({
				prefix: e.prefix,
				id: e.id
			});
			if (typeof t != "boolean") throw TypeError("statewire: accept must return a boolean");
			if (!t) return W();
		}
		for (; f.has(e.key);) await f.get(e.key);
		if (p) return new Response("disposed", { status: 410 });
		let n = !d.has(e.key);
		if (n && d.size >= r && !y()) return Response.json({ detail: "statewire: instance limit reached" }, { status: 503 });
		let i = m(e.prefix, e.id);
		d.delete(e.key), d.set(e.key, i), i.active += 1;
		let o = null;
		try {
			return o = await t(i), n && (dc(o) || [
				401,
				403,
				405
			].includes(o.status)) ? (--i.active, o) : Jf(o, () => --i.active);
		} finally {
			if (o === null && --i.active, n && (o === null || dc(o) || [
				401,
				403,
				405
			].includes(o.status)) && i.active === 0 && ac(i.host) && d.get(e.key) === i) {
				d.delete(e.key);
				let t = i.host.close().catch((e) => console.error("statewire: closing an unused instance failed", e)).finally(() => f.delete(e.key));
				f.set(e.key, t), await t;
			}
		}
	}, x = async (e, t) => {
		if (s === null || e.method !== "GET") return W();
		let n = na(l, Object.fromEntries(e.headers));
		if (n !== null) return Response.json({ detail: n }, { status: 403 });
		let r = v(t);
		return r === null ? W() : b(r, async (n) => {
			let i = Vf(Rf(n.cell.surface), r.rest).find(({ route: e }) => e.methods.get("*")?.mcp === !0)?.route.methods.get("*");
			return i === void 0 || !i.mcp ? W() : s.metadata(e, t, i.scopes) ?? W();
		});
	}, S = (e, t, n) => {
		let r = d.get(t.key)?.cell.surface ?? null, i = r === null ? jf.has(t.rest) ? "statewire" : W() : Wf(r, e, t.rest);
		if (i instanceof Response) return i;
		if (i === "statewire" && t.rest === "/ws" && Uf(e)) {
			let t = nc(e, n);
			return t instanceof Response ? t : uc(t);
		}
		return Response.json({ detail: n }, { status: 403 });
	};
	return Object.assign(async (e) => {
		if (p) return new Response("disposed", { status: 410 });
		let { pathname: t } = new URL(e.url), n = Of(t);
		if (n !== null) return x(e, n);
		let r = v(t);
		if (r === null) return W();
		let i = na(l, Object.fromEntries(e.headers));
		return i === null ? b(r, (t) => _(t, e, r.rest)) : S(e, r, i);
	}, {
		reconnect: ((e, t, n) => {
			for (let { host: r } of d.values()) r.reconnect(e, t, n);
		}),
		close: async () => {
			p = !0, await Promise.all([...[...d.values()].map(({ host: e }) => e.close()), ...f.values()]);
		}
	});
}, Xf = (e) => {
	let t = Array.isArray(e) ? e : e.caller.claims.roles;
	return t.includes("owner") || t.includes("editor");
}, Zf = () => new Response(null, { status: 403 });
function Qf(e) {
	let t = () => e?.appos;
	return {
		authorize: async ({ httpHeaders: e }) => {
			let n = t()?.passport;
			if (!n) throw Zf();
			let r;
			try {
				r = await n.validate(new Request("https://appos.invalid/", { headers: e }));
			} catch {
				throw Zf();
			}
			if (!r) throw Zf();
			return Ki(r.sub, { claims: { roles: r.scopes } });
		},
		allowedOrigins: (e) => t()?.origins?.includes(e) ?? !1
	};
}
var $f = "/file/this";
function ep(e, t, n) {
	let r = np(n), i = Yf({
		hosts: { "/file": () => e() },
		clients: () => r,
		clientIdleMs: tp,
		...Qf(t)
	});
	return async (e) => {
		let t = new URL(e.url), n = t.pathname === "/mcp" ? "/mcp" : t.pathname.startsWith("/sw/") ? t.pathname.slice(3) : void 0;
		return n === void 0 ? Response.json({
			error: "not-found",
			message: "Not found."
		}, { status: 404 }) : i(new Request(new URL(`${$f}${n}${t.search}`, t), e));
	};
}
var tp = 6048e5;
function np(e) {
	let t = (t, ...n) => e.exec(t, ...n).toArray();
	return t("CREATE TABLE IF NOT EXISTS statewire_clients (id TEXT PRIMARY KEY, touched INTEGER NOT NULL, lanes TEXT NOT NULL, principal TEXT)"), {
		load: (e) => {
			let [n] = t("SELECT touched, lanes, principal FROM statewire_clients WHERE id = ?", e);
			return n ? {
				id: e,
				touched: Number(n.touched),
				lanes: JSON.parse(String(n.lanes)),
				principal: n.principal === null ? void 0 : String(n.principal)
			} : null;
		},
		save: (e) => {
			for (let n of e) t("INSERT OR REPLACE INTO statewire_clients (id, touched, lanes, principal) VALUES (?, ?, ?, ?)", n.id, n.touched, JSON.stringify(n.lanes), n.principal ?? null);
		},
		prune: (e) => void t("DELETE FROM statewire_clients WHERE touched < ?", e)
	};
}
// apps/draw/src/board.ts
var rp = [
	"#111111",
	"#e5484d",
	"#f76b15",
	"#ffc53d",
	"#30a46c",
	"#0090ff",
	"#8e4ec6"
], ip = {
	min: -.5,
	max: 10
};
function ap(e) {
	if (op(e)) return {
		id: e.id,
		color: e.color,
		size: e.size,
		points: [...e.points]
	};
}
function op(e) {
	let t = e;
	return !!t && typeof t.id == "string" && /^[A-Za-z0-9_-]{1,40}$/.test(t.id) && typeof t.color == "string" && rp.includes(t.color) && typeof t.size == "number" && t.size > 0 && t.size <= .05 && Array.isArray(t.points) && t.points.length >= 2 && t.points.length <= 4e3 && t.points.length % 2 == 0 && t.points.every((e) => typeof e == "number" && Number.isFinite(e) && e >= ip.min && e <= ip.max);
}
// apps/draw/backend/index.ts
var sp = "statewire:snapshot", cp = class {
	#e;
	constructor(e) {
		this.#e = e, e("CREATE TABLE IF NOT EXISTS strokes (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, by TEXT, stroke TEXT NOT NULL)"), e("CREATE TABLE IF NOT EXISTS draw_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
	}
	migrate(e) {
		if (this.#e("SELECT 1 FROM draw_meta WHERE key = 'migrated'").length) return;
		let t = e?.strokes;
		if (Array.isArray(t)) for (let e of t) {
			let t = ap(e);
			t && this.add({
				...t,
				...typeof e?.by == "string" ? { by: e.by } : {}
			});
		}
		this.#e("INSERT INTO draw_meta (key, value) VALUES ('migrated', ?)", String(Date.now()));
	}
	all() {
		return this.#e("SELECT stroke FROM strokes ORDER BY seq").flatMap((e) => {
			let t = JSON.parse(String(e.stroke)), n = ap(t);
			return n ? [{
				...n,
				...typeof t.by == "string" ? { by: t.by } : {}
			}] : [];
		});
	}
	add(e) {
		this.#e("INSERT OR IGNORE INTO strokes (id, by, stroke) VALUES (?, ?, ?)", e.id, e.by ?? null, JSON.stringify(e));
	}
	removeLast(e) {
		let [t] = this.#e("DELETE FROM strokes WHERE seq = (SELECT MAX(seq) FROM strokes WHERE by = ?) RETURNING id", e);
		return t ? String(t.id) : void 0;
	}
	clear() {
		this.#e("DELETE FROM strokes");
	}
	page(e) {
		let t = this.all(), n = [], r = 0, i = Math.max(0, Math.floor(e) || 0);
		for (; i < t.length && (r += JSON.stringify(t[i]).length, !(n.length && r > lp)); i++) n.push(t[i]);
		return {
			strokes: n,
			...i < t.length ? { next: i } : {}
		};
	}
}, lp = 262144, up = (e) => {
	if (!Xf(e)) throw new A("Only the board's owner and editors draw on it.", { code: "forbidden" });
	return e.caller.auth;
}, dp = 1e4, fp = Sn((e) => {
	let [t] = ui(() => ({
		strokes: e.all(),
		live: {}
	})), n = (0, mt.useRef)(void 0);
	return (0, mt.useEffect)(() => {
		let e, r = () => {
			e = void 0;
			let n = Date.now(), i = 1e400;
			for (let [e, r] of Object.entries(t.live)) {
				let a = (r.at ?? 0) + dp - n;
				a <= 0 ? delete t.live[e] : i = Math.min(i, a);
			}
			i !== 1e400 && (e = setTimeout(r, i));
		};
		return n.current = () => void (e ??= setTimeout(r, dp)), () => clearTimeout(e);
	}, [t]), {
		state: t,
		commands: Oi({
			draw(e) {
				let r = up(this), i = ap(e);
				if (!i) throw new A("Not a stroke.");
				t.strokes.some((e) => e.id === i.id) || (t.live[r] = {
					...i,
					by: r,
					at: Date.now()
				}, n.current?.());
			},
			commit(n) {
				let r = up(this), i = ap(n);
				if (!i) throw new A("Not a stroke.");
				if (delete t.live[r], t.strokes.some((e) => e.id === i.id)) return;
				if (t.strokes.length >= 5e3) throw new A("This board is full. Clear it to keep drawing.");
				let a = {
					...i,
					by: r
				};
				e.add(a), t.strokes.push(a);
			},
			takeIn(n) {
				let r = up(this);
				if (!this.caller.claims.roles.includes("owner")) throw new A("Only the board's owner moves a board into it.", { code: "forbidden" });
				if (!Array.isArray(n)) throw new A("Not strokes.");
				for (let i of n) {
					let n = ap(i);
					if (!n || t.strokes.some((e) => e.id === n.id)) continue;
					if (t.strokes.length >= 5e3) throw new A("This board is full.");
					let a = {
						...n,
						by: r
					};
					e.add(a), t.strokes.push(a);
				}
			},
			undo() {
				let n = up(this), r = e.removeLast(n);
				r && (t.strokes = t.strokes.filter((e) => e.id !== r));
			},
			clear() {
				up(this), e.clear(), t.strokes = [], t.live = {};
			}
		})
	};
}), pp = class extends e {
	#e = new cp((e, ...t) => this.ctx.storage.sql.exec(e, ...t).toArray());
	#t;
	constructor(...e) {
		super(...e), this.#e.migrate(this.ctx.storage.kv.get(sp));
	}
	strokes(e = 0) {
		return this.#e.page(e);
	}
	fetch(e) {
		return this.#t ??= ep(() => fp(this.#e), this.env, this.ctx.storage.sql), this.#t(e);
	}
};
export { pp as Board };
