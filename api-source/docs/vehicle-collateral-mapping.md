---
title: Vehicle collateral mapping
order: 2
categories: []
loanTypes: [VL]
hideFromCompetitors: false
---

How your fields map to the vehicle collateral elements in the Consumer API.

| Your field | XSD element | Notes |
| --- | --- | --- |
| VIN | `Vehicle/VIN` | 17 chars, no I/O/Q |
| Model year | `Vehicle/Year` | 4-digit |
| Odometer | `Vehicle/Mileage` | Required by most lenders for USED |
| New / used | `Vehicle/Condition` | `NEW` or `USED` |
