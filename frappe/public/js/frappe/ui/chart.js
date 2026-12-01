import { Chart } from "frappe-charts/dist/frappe-charts.esm";

frappe.provide("frappe.ui");

// Baron themes: charts use the navy + gold palette unless the chart has its own
// colours. Frappe's built-in default names ("light-blue", "blue"…) count as "not
// chosen"; an explicit hex/rgb colour (e.g. set on a Dashboard Chart) is kept.
const BARON_CHART_COLORS = [
	"#1E2A5A", "#C9A227", "#4F7BD9", "#2E9E6A", "#C2475A", "#8A6BD1", "#3BA6B8", "#D9853B",
];
const BARON_CHART_COLORS_DARK = [
	"#7B8FE0", "#D9B43F", "#5FA8F0", "#5FD39A", "#FF8593", "#B79CF0", "#6FD0E0", "#F2B95A",
];
function baron_chart_colors(colors) {
	if (document.documentElement.getAttribute("data-brand") !== "baron") return colors;
	const chosen = (colors || []).filter(
		(c) => typeof c === "string" && (c.startsWith("#") || c.startsWith("rgb") || c.startsWith("hsl"))
	);
	if (chosen.length) return colors;
	const dark = document.documentElement.getAttribute("data-theme") === "dark";
	return dark ? BARON_CHART_COLORS_DARK : BARON_CHART_COLORS;
}

frappe.Chart = class BaronChart extends Chart {
	constructor(parent, options = {}) {
		options.colors = baron_chart_colors(options.colors);
		super(parent, options);
	}
};

frappe.ui.RealtimeChart = class RealtimeChart extends frappe.Chart {
	constructor(element, socketEvent, maxLabelPoints = 8, data) {
		super(element, data);
		if (data.data.datasets[0].values.length > maxLabelPoints) {
			frappe.throw(
				__(
					"Length of passed data array is greater than value of maximum allowed label points!"
				)
			);
		}
		this.currentSize = data.data.datasets[0].values.length;
		this.socketEvent = socketEvent;
		this.maxLabelPoints = maxLabelPoints;

		this.start_updating = function () {
			frappe.realtime.on(this.socketEvent, (data) => {
				this.update_chart(data.label, data.points);
			});
		};

		this.stop_updating = function () {
			frappe.realtime.off(this.socketEvent);
		};

		this.update_chart = function (label, data) {
			if (this.currentSize >= this.maxLabelPoints) {
				this.removeDataPoint(0);
			} else {
				this.currentSize++;
			}
			this.addDataPoint(__(label), data);
		};
	}
};
