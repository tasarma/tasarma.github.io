+++
title = "Foreign Function Interface (FFI) in Rust, Part 1: Unsafe Foundations"
description = "Learn why Rust uses unsafe code at language boundaries, what unsafe operations allow, and the pointer, NonNull, and memory layout basics you need before writing FFI code."
weight = 1
date = 2026-07-17

[taxonomies]
categories = ["Rust"]

[extra]
comment = true
+++

Imagine you're working with an existing C project and want to migrate it to Rust. Or maybe you're starting a new project in Rust but need to keep some existing C code. In both cases, the **Foreign Function Interface (FFI)** lets the two languages work together without rewriting everything at once.

There's another reason I find FFI interesting: it shows how differently Rust and C handle memory. So before getting to FFI itself (that's Part 2), this post covers the foundations it's built on.

Here's where you're heading, a Rust call into C's `strlen`:
```rust, linenos
use std::ffi::{c_char, CStr};

unsafe extern "C" {
    fn strlen(s: *const c_char) -> usize;
}

let name: &CStr = c"ferris";

// SAFETY: `name` is a valid, NUL-terminated C string that outlives the call.
let len = unsafe { strlen(name.as_ptr()) };
assert_eq!(len, 6);
```
By the end of this post, you'll know why each piece is there: the `unsafe extern` block, the raw pointer, and the `// SAFETY:` comment.

## Why FFI Needs _Unsafe_ Rust
{% character() %}
Wait a second! Isn't Rust popular because of its safety guarantees?
{% end %}

Exactly! Rust's compiler enforces rules around references, mutation, and memory access to help prevent Undefined Behavior (UB)[^1]. These rules are a big part of what makes Rust reliable.

But there's a catch: those guarantees don't extend to code written in another language. Rust's borrow checker can't verify what happens inside a C function, and C doesn't enforce Rust's borrowing rules.

So, what happens when Rust needs to work with code that the compiler can't verify?

{% character(position="left") %}
That's where **Unsafe Rust** comes in!
{% end %}

### What the `unsafe` Keyword Unlocks
Suppose a C library gives Rust a pointer to some memory. How does Rust know that the pointer still refers to valid, live memory? It can't tell just by looking at the pointer. This is where you need `unsafe`.

The `unsafe` keyword tells the compiler that you're taking responsibility for operations whose safety it can't verify. **It doesn't make the code safe, and it doesn't turn off Rust's other compiler checks.**

Instead, `unsafe` allows a small set of operations that need extra guarantees from you[^4]:
- Dereferencing a raw pointer
- Calling an `unsafe` function
- Reading or writing a `static mut` or an `extern` static
- Accessing a field of a `union` (other than assigning to it)
- Implementing an `unsafe` trait like `Send` or `Sync` (written as `unsafe impl`)
- Declaring an `extern` block: since the 2024 edition, it must be written as `unsafe extern "C" { ... }`
- Applying an unsafe attribute, such as `#[unsafe(no_mangle)]`

You'll meet the last two the moment you start writing FFI code, so keep them in mind for Part 2.

**Anything else inside an `unsafe` block is checked as usual by the compiler.** `unsafe` doesn't remove the need to reason about memory safety. It marks the places where the compiler needs you to uphold guarantees it can't establish on its own.

### Safety Contracts
So, how do you make sure an unsafe operation is actually sound?

Start by identifying its _safety contract_: the conditions that must hold for the operation to be valid. Rust makes you think about these conditions from two perspectives:
- **The caller's responsibility:** An `unsafe fn` can require callers to uphold specific conditions.
- **The implementer's responsibility:** An `unsafe` block needs a justification for why the operation's safety requirements are satisfied.

Here's how this works in practice:

```rust, linenos
/// Loads a 64-bit integer from a raw memory address.
///
/// # Safety
///
/// The caller must guarantee that the pointer is aligned, non-null,
/// and points to a fully initialized `i64` that will not be altered 
/// during the execution of this function.
pub unsafe fn load_i64_safely(location: *const i64) -> i64 {
    // SAFETY: We trust the caller's guarantee that `location` 
    // points to valid memory.
    unsafe { *location }
}
```
The function dereferences a raw pointer. The compiler can't prove that the pointer is valid, so the function's safety contract places that responsibility on the caller.

The `# Safety` section spells out the conditions that must hold before the function can be called soundly. It isn't documentation for the sake of documentation. It gives callers a concrete set of requirements to check and gives reviewers a way to reason about the code.

Now call the function:
```rust, linenos
let data_point: i64 = 42;
    
// SAFETY: `&data_point` produces a non-null, aligned and initialized reference
// that is safely coerced to a raw pointer, satisfying all safety requirements.
let fetched_value = unsafe { load_i64_safely(&data_point) };
```
Here, `&data_point` is coerced into a raw pointer to `i64`. `data_point` is initialized, properly aligned, alive for the duration of the call, and not modified during it. Those facts satisfy the function's documented contract.

The `// SAFETY:` comment explains why. It's a useful habit because it forces you to make your assumptions explicit instead of trusting that the code will work.


## References Carry Guarantees, Raw Pointers Don't
In C, pointers come with responsibilities. You have to keep track of whether a pointer is null, who owns the memory, and how long that memory stays alive. These rules usually live in your head, in API conventions, and sometimes in the documentation.

Rust takes a different approach. Its reference types and borrow checker encode many of these ownership and lifetime rules into the type system.

{% character() %}
It sounds great! So, what does a reference (`&T` or `&mut T`) guarantee for us?
{% end %}

A Rust reference (`&T` or `&mut T`) comes with several important guarantees:
- **Non-null:** Never points to null memory.
- **Aligned:** The memory address satisfies the alignment requirements of `T`.
- **Valid:** Points to live, fully initialized data.
- **Lifetime-bound:** It cannot outlive the data it refers to. The borrow checker enforces this relationship in safe Rust.
- **Aliasing-controlled:** Either many readers (`&T`) or **one** writer (`&mut T`), **never** both.

{% note(clickable=true, hidden=true, header='The compiler optimizes based on these guarantees.') %}
These guarantees don't just protect your program; they also give the compiler room to optimize your code.

For example, a shared reference (`&T`) promises that its data won't be mutated (unless the data sits inside an `UnsafeCell`, the building block of interior mutability), so the compiler can make assumptions about repeated reads. An exclusive `&mut T` gives it even stronger guarantees about conflicting accesses.

These assumptions enable optimizations such as reordering certain operations, or loading a value into a CPU register (a tiny, ultra-fast storage location inside the CPU) once instead of repeatedly loading it from memory. None of these optimizations is guaranteed; the generated machine code depends on the surrounding code.

Violating the requirements for creating or using a reference can result in UB.
{% end %}

### Raw Pointers: Safe to Create, Unsafe to Dereference
Rust also has raw pointers, `*const T` and `*mut T`, which are similar to C's `const T *` and `T *`. Unlike Rust references, **raw pointers don't carry guarantees about nullability, alignment, validity, or the lifetime of the memory they point to**.

{% character() %}
Wait! Why does Rust even have them if they don't come with these guarantees?
{% end %}

{% character(position="left") %}
Because C hands us raw addresses, and Rust needs a type that can hold them without making promises it can't keep!
{% end %}

Creating or copying a raw pointer (even a null one) is completely safe. Dereferencing it is `unsafe`, because you must guarantee that the pointer is valid for the access.
```rust, linenos
let mut score = 100_u64;

// Creating raw pointers is entirely safe in Rust.
let ptr: *mut u64 = &mut score;
let empty_ptr: *const u64 = std::ptr::null();

assert!(!ptr.is_null());
assert!(empty_ptr.is_null());

// SAFETY: `ptr` comes directly from a valid mutable reference. 
// It is properly aligned, non-null, and no other code
// touches `score` during this operation.
unsafe {
    *ptr += 25;
    assert_eq!(ptr.read(), 125);
}
```
You don't need an `unsafe` block to create either pointer or to check whether it's null. You only need `unsafe` when you access the memory through `ptr`.

The core raw pointer methods:
- **is_null():** Checks whether the pointer is null (safe).
- **cast():** Changes the type the pointer points to (safe).
- **add():** Performs pointer arithmetic (**unsafe**, because the resulting pointer must stay within the bounds of the original allocation). `wrapping_add()` is the safe alternative, but the resulting pointer may not be valid to dereference.
- **read() / write(value):** Copy a value out of or into memory without creating an intermediate Rust reference (**unsafe**). The pointer must still be valid for the access and properly aligned, and `read()` requires it to point to an initialized value. `write()` doesn't drop the old value.

### Write Permission Depends on How a Pointer Was Created
In C, you can cast away `const` and write through the pointer, as long as the object it points to wasn't itself defined `const` (writing to a `const` object is UB in C too).

Rust is stricter: **whether you are allowed to write through a pointer depends on its lineage (how it was created), not just its type.**

If a raw mutable pointer (`*mut T`) is derived from a shared reference (`&T`), you **must never write through it**. Doing so causes UB, because a `&T` promises the compiler that the data is immutable.

The compiler catches obvious cases. In fact, **the following snippet doesn't compile**; the deny-by-default `invalid_reference_casting` lint[^5] rejects it:

```rust, linenos
let original = 11_i32;
    
// A shared (immutable) reference
let shared_ref: &i32 = &original;

// Casting it to a mutable raw pointer doesn't magically make it safe to write to
let bad_ptr = shared_ref as *const i32 as *mut i32;

// UB! Writing here violates the contract of the original &i32 reference.
unsafe { *bad_ptr = 99; }
```
```
error: assigning to `&T` is undefined behavior, consider using an `UnsafeCell`
```

The borrow checker tracks references (`&` and `&mut`), but it **cannot track raw pointers**. So you can trick the compiler into letting you mutate data while a shared reference is alive. That's still UB, even if the code compiles and runs:
```rust, linenos
let mut number = 11_i32;
    
// Create a raw mutable pointer from a mutable reference
let raw_writer = &mut number as *mut i32;

// A normal shared reference to the same data
let observer = &number; 

// SAFETY VIOLATION: The borrow checker has no idea `raw_writer` 
// and `observer` point to the same memory because it only tracks references.
// Writing here while a shared reference is alive is UB!
unsafe {
    *raw_writer = 50;
}

// This might print 50, but the program is technically invalid. 
println!("{observer}");
```

{% note(clickable=true, hidden=true, header='Try running this through Miri!') %}
[**Miri**](https://github.com/rust-lang/miri) is an interpreter for Rust's Mid-level Intermediate Representation (MIR). It detects several classes of UB, including invalid pointer accesses, use-after-free, and certain aliasing violations.

Install it with `rustup +nightly component add miri` and run your program with `cargo +nightly miri run`. It will report the write through `raw_writer` as UB.
{% end %}

### Turning Raw Pointers Into References
C libraries hand you raw pointers, but you'll want to use them in ordinary Rust code. Converting them into references (`&T` or `&mut T`) gets you Rust's reference guarantees back. Rust provides two common ways to do this:

- **Direct dereferencing:** `&*ptr` or `&mut *ptr`. (**Warning:** If the pointer is null, this is UB. Debug builds may catch it with a panic[^6], but you must not count on it.)

- **Built-in methods:** `ptr.as_ref()` and `ptr.as_mut()`. These return `Option<&T>` / `Option<&mut T>`, so a null pointer becomes `None` instead of UB. They are still `unsafe` to call, though.

**Why is this unsafe?** The compiler **cannot check** whether a raw pointer meets Rust's reference guarantees, and it has no idea how long the C code will keep that memory alive. So **you** must guarantee several things before creating a reference:

- **Validity:** The pointer must be non-null, properly aligned, and point to a valid value of the expected Rust type.
- **Lifetime:** The memory must remain alive for the entire lifetime of the resulting reference.
- **Aliasing:** The memory must not be accessed in a way that violates the reference's aliasing requirements.

Here's a small example:
```rust, linenos
#[repr(C)] // We'll cover `repr(C)` at the end of this post.
pub struct AppStatus {
    pub is_running: bool,
    pub error_code: u32,
}

/// Converts a raw pointer from an external C runtime into a safe Rust reference.
///
/// # Safety
///
/// The caller must ensure that `raw_ptr` is either null or points to a 
/// properly aligned, fully initialized `AppStatus` instance that remains 
/// alive and unmodified for the entire duration of lifetime `'a`.
pub unsafe fn status_from_ffi<'a>(raw_ptr: *const AppStatus) -> Option<&'a AppStatus> {
    // SAFETY: We rely entirely on the caller's contract to guarantee 
    // that the pointer is valid and that its memory won't be freed early.
    unsafe { raw_ptr.as_ref() }
}
```
The explicit lifetime `'a` tells Rust how long the returned reference is valid, but it doesn't extend the lifetime of the underlying C allocation.

Also, don't let the `Option` type fool you! It only handles the null-pointer case. It doesn't check whether **a non-null pointer refers to live, aligned, initialized memory**. You still need to uphold every safety requirement for creating the reference.

## NonNull: Putting "Never Null" Into the Type
A Rust raw pointer (`*const T` or `*mut T`) mirrors a C-style pointer. Because of this, it has **no validity invariants:** it can hold any address, including **0x0 (NULL)**.

{% note(clickable=true, hidden=true, header='Why is `0x0` important?') %}
A `null pointer` is a special value indicating that a pointer doesn't point to **any valid memory location**. In Rust, this is a rule of the language itself: a null pointer is never valid to dereference, no matter what the hardware or operating system would do.

(As a side note, numerically `0x0` is a valid number in the CPU's address space. Operating systems typically leave that address unmapped so that accidental null accesses crash instead of silently reading data.)

For types that can never be null, such as references, `Box<T>`, and `NonNull<T>`, Rust uses the null value to represent `Option::None`. More on that below.
{% end %}

In C, whether a pointer may be null depends on the contract of the function or API you're using.

{% character() %}
Wouldn't it be nice to represent this in Rust's type system?
{% end %}

Yes, you can! Rust provides `NonNull<T>`[^3] to encode that contractual knowledge directly into the type system.

`NonNull<T>` is a `*mut T` with one ironclad guarantee: **it's never null**. (It also differs from `*mut T` by being _covariant_ over `T`, which matters when building your own data structures.) However, it does **not guarantee that the memory it points to is valid, initialized, or still alive** (e.g., `NonNull::dangling()`).

There are several ways to create a `NonNull<T>`:
- `NonNull::new(ptr)`: returns an `Option<NonNull<T>>`, handling potential nulls gracefully.
- `NonNull::from(reference)`: converts a `&T` or `&mut T`. This is safe, since references can never be null.
- `NonNull::new_unchecked(ptr)`: skips the null check entirely. It's an `unsafe` function, and passing null is UB.
- `NonNull::dangling()`: provides an aligned, non-null pointer, often used for empty collections. It must not be used as a "not yet initialized" marker, since its address may coincide with a real value.

Some useful methods: `as_ptr()` gives you a raw pointer back (`*mut T`) for C interop, and `as_ref()` / `as_mut()` turn it into references. The latter two are `unsafe` for the same reasons as with raw pointers: non-null doesn't mean aligned, alive, or valid.

Here's a small example:

```rust, linenos
use std::ptr::NonNull;

let mut a = 1_u32;

// Create a NonNull pointer from a mutable reference.
let non_null_ptr: NonNull<u32> = NonNull::from(&mut a);

// SAFETY: The pointer originates from `&mut a`.
// `a` remains alive, and no conflicting access occurs.
unsafe {
    *non_null_ptr.as_ptr() += 1;
}

assert_eq!(a, 2);

// A null pointer cannot become NonNull.
let from_c: *mut u32 = std::ptr::null_mut();
assert!(NonNull::new(from_c).is_none());
```

Notice that you didn't need `unsafe` to create the `NonNull<T>`, because you started from a valid reference.

### Null-Pointer Optimization: `Option<NonNull<T>>` Costs Nothing Extra
Now comes the interesting part!

Because `NonNull<T>` forbids the all-zeros bit pattern (`0`), that forbidden value creates what Rust calls a **niche**. The compiler takes advantage of it via **Null-Pointer Optimization (NPO).**

A reference `&T` never points to `0x0`. A raw pointer `*const T`, on the other hand, can legally hold `0x0` or any other address, just like in C.

So Rust can't use `0x0` to mean `None`. If you wrap a raw pointer in `Option<*const T>`, the compiler has to store an extra tag to track `Some` or `None`, which doubles its size on a typical 64-bit platform:
```text
Option<*const T>  ──►  Total Size: 16 Bytes (Wastes Space!)
+-----------------------------------+-----------------------------------+
|       Pointer Address             |   Tag (1 Byte) + Padding (7 Bytes)|
|          (8 Bytes)                |                                   |
| (Can be 0x0, or any valid address)|     (Tracks if it's Some/None)    |
+-----------------------------------+-----------------------------------+
```

{% note(clickable=true, hidden=true, header='Why 16 bytes and not 9?') %}
The tag only needs 1 byte, which would give an awkward 9-byte value. But a type's size must always be a multiple of its alignment, so that every element of an array like `[Option<*const T>; N]` stays properly aligned. The pointer has an alignment of 8 bytes, so the compiler adds 7 bytes of padding and the total becomes 16 bytes.
{% end %}

That's where NPO starts shining! `NonNull<T>` tells Rust: "I promise this pointer will **never** be `0x0`."

Because `0x0` is now free, the compiler uses it to represent `None`. The extra tag disappears, and the value shrinks back down to a single pointer width:

```text
Option<NonNull<T>>  ──►  Total Size: 8 Bytes (Compact & Optimized!)
+-----------------------------------------------------------------------+
|                       Pointer Address (8 Bytes)                       |
|                                                                       |
|   • If value is 0x00000000 ───────► Rust treats it as NONE            |
|   • If value is any other address ─► Rust treats it as SOME (Data)    |
+-----------------------------------------------------------------------+
```
As a result, `Option<NonNull<T>>` **takes up exactly the same space as a single pointer**[^7]. You can check it yourself:
```rust, linenos
use std::mem::size_of;
use std::ptr::NonNull;

// On a 64-bit target:
assert_eq!(size_of::<*const u8>(), 8);
assert_eq!(size_of::<Option<*const u8>>(), 16);
assert_eq!(size_of::<Option<NonNull<u8>>>(), 8);
```

{% note(clickable=true, hidden=true, header='What’s guaranteed?') %}
The compiler has freedom over how it structures an `Option`, using unused bit patterns (niches) to save memory. For some specific types, however, the standard library guarantees that `Option<T>` has the same size, alignment, and function call ABI as `T`: `&T` and `&mut T`, `Box<T>`, `NonNull<T>`, `NonZero` integers (`NonZero<u32>`, etc.), function pointers (including `extern "C" fn`), and `#[repr(transparent)]` structs wrapping one of these.

For function pointers and `NonZero` integers, `None` is always represented as all zeros. For `&T`, `&mut T`, `Box<T>`, and `NonNull<T>`, this holds when `T` is `Sized` (its size is known at compile time).

This guarantee is what lets you use these types in FFI signatures, for example `Option<NonNull<T>>` in place of a nullable C pointer.
{% end %}


## Memory Layout: Size, Alignment, and `repr`
One more topic before FFI: how C and Rust store data in memory.

**Size** is the total number of bytes a type occupies in memory.

**Alignment** is a requirement that a value's memory address must be a multiple of its alignment. For example, a 4-byte `i32` with an alignment of 4 must start at an address divisible by 4.

Every type has a `size` and an `alignment`, and both are known at compile time:
```rust, linenos
use std::mem::{align_of, size_of};

assert_eq!((size_of::<i8>(), align_of::<i8>()), (1, 1));
assert_eq!((size_of::<i32>(), align_of::<i32>()), (4, 4));
assert_eq!((size_of::<i64>(), align_of::<i64>()), (8, 8));
assert_eq!((size_of::<[i64; 2]>(), align_of::<[i64; 2]>()), (16, 8));
```
These values are typical for common platforms, but exact sizes and alignments depend on the target architecture and ABI. For example, `align_of::<i64>()` is 4 on 32-bit x86 Linux.

Accessing a value through a misaligned pointer is UB in Rust. Depending on the architecture, misaligned memory accesses might be handled transparently, incur a performance penalty, or cause a hardware fault.

**std::alloc::Layout** is the standard library type that bundles size and alignment together:

```rust, linenos
use std::alloc::Layout;

let small = Layout::new::<i32>();
assert_eq!((small.size(), small.align()), (4, 4));

let big = Layout::array::<i32>(4)
    .expect("array layout is too large");

assert_eq!((big.size(), big.align()), (16, 4));
```
Why does `Layout::array` return a `Result`? Because calculating the total size of a large array can overflow the supported size range.

### C Keeps Field Order, Rust Doesn't
C and Rust don't necessarily arrange struct fields the same way. Here's how C lays out a struct:
```c, linenos
#include <stdbool.h>
#include <stdint.h>

struct SensorRecord {
  bool active;        // Size: 1 byte, Alignment: 1
  uint32_t reading;   // Size: 4 bytes, Alignment: 4
  uint8_t category;   // Size: 1 byte, Alignment: 1
};

// Assuming the target ABI uses these sizes and alignments,
// the memory layout looks like this:
offset  0          1               4             8      9              12
        ├ active ──┼─── padding ───┼── reading ──┼ cat ─┼── padding ────┤
```
The fields appear in the exact order they're declared: `active`, `reading`, and `category`.

Each field starts at an offset matching its alignment, and the compiler inserts **padding** (unused bytes) between fields to keep them aligned. It also pads the end so the total size is a multiple of the struct's alignment. Here, the largest field alignment is 4 bytes, so the struct occupies 12 bytes.

Rust, unlike C, doesn't guarantee that fields stay in declaration order. The compiler is free to choose a different layout, including reordering fields to save memory. A possible layout for the same struct:
```rust, linenos
struct SensorRecord {
    active: bool,   // Size: 1 byte, Alignment: 1
    reading: u32,   // Size: 4 bytes, Alignment: 4
    category: u8,   // Size: 1 byte, Alignment: 1
}

// This is an illustrative layout, not a guarantee.
offset  0             4      5      6                8
        ├─── reading ──┼ active ┼ cat ─┼── padding ──┤
```
Here, the compiler places the field with the largest alignment (`u32`) first, followed by the smaller fields. That cuts padding and shrinks the struct from 12 to 8 bytes.

Great for pure Rust code, but it breaks instantly when you interface with C.

{% character() %}
So if C receives a pointer to this Rust struct and expects `active` at offset `0`, but Rust has placed `reading` there instead, C will read the wrong bytes as `active`?

How do we make sure both languages agree on the struct's memory layout?
{% end %}


### `#[repr(C)]` Makes Rust Use C's Layout
Rust provides the `repr` attribute to control how a type is represented in memory. You need it for:

- **Interoperability:** Sharing structs with C libraries, system APIs, or other components that expect a specific memory layout, where the Rust type must match it exactly.
- **Layout control:** When you need predictable field ordering and alignment according to the target C ABI.

There are several `repr` options, but `#[repr(C)]` is the one you'll use most often for C FFI. It works on `struct`, `enum`, and `union` definitions:
```rust, linenos
#[repr(C)]
struct SensorRecord {
    active: bool,   // Size: 1 byte, Alignment: 1
    reading: u32,   // Size: 4 bytes, Alignment: 4
    category: u8,   // Size: 1 byte, Alignment: 1
}

// Assuming the same sizes, alignments, and ABI rules
// as our earlier C example, the layout is:
offset  0          1               4             8      9              12
        ├ active ──┼─── padding ───┼── reading ──┼ cat ─┼── padding ────┤
```
With `#[repr(C)]`, Rust keeps the declaration order and applies the target platform's C layout rules, giving you the same 12 bytes as the C version.

Rule of thumb: if C ever reads or writes a struct's fields, put `#[repr(C)]` on it. Without it, the layout is whatever the Rust compiler picked, and that can change between compiler versions.

In Part 2, you'll put all of these pieces together: declaring `unsafe extern "C"` blocks, calling C functions from Rust, and exposing Rust functions to C.

Lastly, thanks a lot to Mainmatter's C to Rust Migration Book[^2], which helped me a lot to grasp these concepts.

## Resources
[^1]: [Undefined Behavior](https://doc.rust-lang.org/reference/behavior-considered-undefined.html)
[^2]: [The C to Rust Migration Book by Mainmatter](https://mainmatter.com/c-to-rust-migration-book/course/welcome.html)
[^3]: [Rust standard library: NonNull](https://doc.rust-lang.org/core/ptr/struct.NonNull.html)
[^4]: [The Rust Reference: Unsafety](https://doc.rust-lang.org/reference/unsafety.html)
[^5]: [rustc lint: invalid_reference_casting](https://doc.rust-lang.org/rustc/lints/listing/deny-by-default.html#invalid-reference-casting)
[^6]: [Announcing Rust 1.86.0: debug assertions for null pointers](https://blog.rust-lang.org/2025/04/03/Rust-1.86.0/)
[^7]: [Rust standard library: Option representation](https://doc.rust-lang.org/std/option/index.html#representation)
