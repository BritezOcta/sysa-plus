import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "./AppError.js";
import { parseNewUserInput } from "./newUserInput.js";

const student = { role: "ALUMNO", dni: "40123456", firstName: " Ana ", lastName: "Pérez", email: " Ana.Perez@Example.com ", legajo: " 48500 ", careerId: "3" };

test("alumno: recorta espacios, normaliza el email y exige legajo y carrera", () => {
  assert.deepEqual(parseNewUserInput(student), {
    role: "ALUMNO",
    dni: "40123456",
    firstName: "Ana",
    lastName: "Pérez",
    email: "ana.perez@example.com",
    legajo: "48500",
    careerId: 3,
  });
});

test("profesor y administrador: no llevan legajo ni carrera (se ignoran)", () => {
  for (const role of ["PROFESOR", "ADMINISTRADOR"]) {
    assert.deepEqual(parseNewUserInput({ ...student, role }), {
      role,
      dni: "40123456",
      firstName: "Ana",
      lastName: "Pérez",
      email: "ana.perez@example.com",
      legajo: null,
      careerId: null,
    });
  }
});

test("rechaza datos inválidos con VALIDATION_ERROR", () => {
  const invalid = [
    null,
    { ...student, role: "DIRECTOR" },
    { ...student, dni: "123" },
    { ...student, dni: "40.123.456" },
    { ...student, firstName: "   " },
    { ...student, lastName: "x".repeat(101) },
    { ...student, email: "sin-arroba" },
    { ...student, email: "a@b" },
    { ...student, legajo: "" },
    { ...student, legajo: "x".repeat(21) },
    { ...student, careerId: undefined },
    { ...student, careerId: "abc" },
  ];
  for (const body of invalid) {
    assert.throws(
      () => parseNewUserInput(body),
      (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === "VALIDATION_ERROR",
      JSON.stringify(body),
    );
  }
});
