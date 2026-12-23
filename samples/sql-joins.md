# SQL JOINs

## Why we need a JOIN

A database splits data into tables so that nothing is written twice.
A JOIN puts the rows back together by matching a column that both tables share.

Our example is a small shop.

customers

| customer_id | name  |
|-------------|-------|
| 1           | Mona  |
| 2           | Karim |
| 3           | Salma |

orders

| order_id | customer_id | total |
|----------|-------------|-------|
| 101      | 1           | 250   |
| 102      | 1           | 90    |
| 103      | 2           | 400   |

Salma has no orders. This is the detail that shows the difference between the join types.

## INNER JOIN

INNER JOIN returns only the rows that have a match in both tables.

SELECT c.name, o.total
FROM customers c
INNER JOIN orders o ON o.customer_id = c.customer_id;

Result: Mona 250, Mona 90, Karim 400. Salma disappears because she has no matching row in orders.

## LEFT JOIN

LEFT JOIN returns every row from the left table, with the matching rows from the right table.
When there is no match, the columns of the right table are NULL.

SELECT c.name, o.total
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.customer_id;

Result: Mona 250, Mona 90, Karim 400, Salma NULL.

## Finding rows with no match

Use a LEFT JOIN and keep the rows where the right side is NULL.

SELECT c.name
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.customer_id
WHERE o.order_id IS NULL;

Result: Salma.

## Common mistake

A condition on the right table inside WHERE, such as WHERE o.total > 100, removes the NULL rows.
The LEFT JOIN then behaves like an INNER JOIN. Put that condition in ON instead.
